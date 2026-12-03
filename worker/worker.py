import os
import time
import json
from datetime import datetime
from pathlib import Path
from dotenv import load_dotenv
import psycopg
from psycopg.rows import dict_row

from poster import publish_menfess_with_music, delete_menfess_media

# Load .env dari root project jika ada
ROOT_DIR = Path(__file__).parent.parent
load_dotenv(ROOT_DIR / ".env")
load_dotenv(Path(__file__).parent / ".env")

DATABASE_URL = os.getenv("DATABASE_URL", "")
MAX_DAILY_POSTS = int(os.getenv("MAX_DAILY_POSTS", "20"))
POST_DELAY_SECONDS = int(os.getenv("POST_DELAY_SECONDS", "180"))
IG_COOLDOWN_SECONDS = int(os.getenv("IG_COOLDOWN_SECONDS", "1800"))

IG_TEMP_RATE_LIMIT_KEYWORDS = (
    "pleasewaitfewminutes",
    "feedbackrequired",
    "ratelimiterror",
    "wait a few minutes",
    "429",
    "action blocked",
    "try again later",
)
IG_SESSION_BLOCK_KEYWORDS = (
    "challengerequired",
    "loginrequired",
    "challenge_required",
    "login_required",
)

if not DATABASE_URL:
    raise RuntimeError("[Config Error] DATABASE_URL tidak ditemukan di .env!")

def recover_stale_processing_jobs(on_startup: bool = False):
    """
    Pulihkan job yang tersangkut di status 'processing' akibat worker crash atau restart.
    - on_startup=True: kembalikan semua 'processing' menjadi 'queued'.
    - on_startup=False: kembalikan 'processing' yang sudah lebih dari 15 menit tanpa progres.
    """
    try:
        with psycopg.connect(DATABASE_URL) as conn:
            with conn.cursor() as cur:
                if on_startup:
                    cur.execute("""
                        UPDATE menfess
                        SET status = 'queued'
                        WHERE status = 'processing';
                    """)
                else:
                    cur.execute("""
                        UPDATE menfess
                        SET status = 'queued'
                        WHERE status = 'processing'
                          AND created_at < (EXTRACT(EPOCH FROM NOW()) * 1000 - 900000);
                    """)
                recovered = cur.rowcount
                conn.commit()
                if recovered > 0:
                    print(f"[Recovery] Memulihkan {recovered} job dari 'processing' kembali ke 'queued'.")
    except Exception as e:
        print(f"[Recovery Error] Gagal memulihkan job processing: {e}")

def claim_next_job():
    """
    Klaim job tertua secara atomik menggunakan FOR UPDATE SKIP LOCKED.
    Menjamin tidak ada race condition dan tidak ada duplicate posting antar worker.
    """
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute("""
                UPDATE menfess
                SET status = 'processing'
                WHERE id = (
                    SELECT id FROM menfess
                    WHERE status = 'queued'
                    ORDER BY created_at ASC
                    LIMIT 1
                    FOR UPDATE SKIP LOCKED
                )
                RETURNING id, content, image_url, song_query, slides_json, flag_reason;
            """)
            job = cur.fetchone()
            conn.commit()
            return job

def mark_job_posted(item_id: str, media_id: str, permalink: str):
    """Update status job menjadi 'posted'."""
    now = int(time.time() * 1000)
    with psycopg.connect(DATABASE_URL) as conn:
        with conn.cursor() as cur:
            cur.execute("""
                UPDATE menfess
                SET status = 'posted', ig_media_id = %s, ig_permalink = %s, posted_at = %s
                WHERE id = %s
            """, (media_id, permalink, now, item_id))
            conn.commit()

def mark_job_failed(item_id: str, error_msg: str):
    """Tandai status job sebagai 'failed' untuk mencegah looping tanpa henti."""
    with psycopg.connect(DATABASE_URL) as conn:
        with conn.cursor() as cur:
            cur.execute("""
                UPDATE menfess
                SET status = 'failed', flag_reason = %s
                WHERE id = %s
            """, (error_msg[:250], item_id))
            conn.commit()

def requeue_job(item_id: str):
    """Kembalikan job ke status 'queued' saat terkena rate limit sementara Instagram."""
    with psycopg.connect(DATABASE_URL) as conn:
        with conn.cursor() as cur:
            cur.execute("""
                UPDATE menfess
                SET status = 'queued'
                WHERE id = %s
            """, (item_id,))
            conn.commit()

def get_today_posted_count() -> int:
    """Hitung jumlah postingan yang sudah berhasil terbit hari ini (mulai pukul 00:00)."""
    start_of_day = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    start_ms = int(start_of_day.timestamp() * 1000)
    with psycopg.connect(DATABASE_URL) as conn:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT COUNT(*) FROM menfess
                WHERE status = 'posted' AND posted_at >= %s
            """, (start_ms,))
            row = cur.fetchone()
            return int(row[0]) if row else 0


def process_takedown_queue():
    """Proses antrean takedown Instagram ('takedown_queued') via instagrapi."""
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT id, ig_media_id FROM menfess
                WHERE status = 'takedown_queued'
                ORDER BY created_at ASC
                LIMIT 1
            """)
            job = cur.fetchone()

    if not job:
        return

    item_id = job["id"]
    media_id = job.get("ig_media_id")
    print(f"\n[Takedown] Memproses takedown IG untuk ID {item_id} (media_id={media_id})...")
    try:
        if media_id:
            delete_menfess_media(media_id)
        with psycopg.connect(DATABASE_URL) as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    UPDATE menfess
                    SET status = 'deleted', flag_reason = NULL
                    WHERE id = %s
                """, (item_id,))
                conn.commit()
        print(f"[Takedown OK] Postingan ID {item_id} berhasil dihapus dari Instagram.")
    except Exception as err:
        err_msg = str(err)[:200]
        print(f"[Takedown Error] ID {item_id}: {err_msg}")
        mark_job_failed(item_id, f"Gagal takedown IG: {err_msg}")

def run_worker():
    safe_db_info = DATABASE_URL.split("@")[-1] if "@" in DATABASE_URL else "configured"
    print("=" * 60)
    print("  MENFESSKAN - PYTHON QUEUE PUBLISHER WORKER (POSTGRESQL)")
    print("=" * 60)
    print(f"[i] Worker aktif. Terhubung ke PostgreSQL: {safe_db_info}")
    print(f"[i] Proteksi akun: maks {MAX_DAILY_POSTS} post/hari | jeda {POST_DELAY_SECONDS}s | cooldown error IG {IG_COOLDOWN_SECONDS // 60} menit")
    recover_stale_processing_jobs(on_startup=True)
    print("[i] Menunggu pesan berstatus 'queued'...")

    while True:
        try:
            process_takedown_queue()

            today_count = get_today_posted_count()
            if today_count >= MAX_DAILY_POSTS:
                print(f"[Quota] Batas harian {today_count}/{MAX_DAILY_POSTS} post tercapai. Menunggu hari berikutnya (cek ulang 60 detik)...")
                time.sleep(60)
                continue

            item = claim_next_job()

            if not item:
                # Antrean kosong, periksa apakah ada job processing tersangkut lalu tidur 10 detik
                recover_stale_processing_jobs(on_startup=False)
                time.sleep(10)
                continue

            item_id = item["id"]
            content = item.get("content", "")
            image_url = item.get("image_url")
            song_query = item.get("song_query")
            slides_json = item.get("slides_json")
            flag_reason = item.get("flag_reason")

            print(f"\n[+] Mengunci atomik & memproses antrean menfess ID: {item_id}")
            print(f"    Konten : \"{content[:60]}...\"")

            # Parse daftar gambar slide
            images = []
            if slides_json:
                try:
                    parsed = json.loads(slides_json)
                    if isinstance(parsed, list):
                        images = [str(u) for u in parsed if u]
                except Exception as e:
                    print(f"[!] Gagal parse slides_json: {e}")

            if not images and image_url:
                images = [image_url]

            # Tentukan musik yang diminta
            music_query = (song_query or "").strip() or None
            if not music_query and flag_reason and flag_reason.startswith("MUSIC:"):
                music_query = flag_reason.replace("MUSIC:", "").strip()

            print(f"    Total Slide: {len(images)}")
            if music_query:
                print(f"    Request Lagu: {music_query}")

            # Buat caption
            music_line = f"🎵 Lagu: {music_query}\n" if music_query else ""
            caption = (
                f"[Stembayo Menfess #{item_id[:8]}]\n\n"
                f"\"{content}\"\n\n"
                f"{music_line}"
                f"---\n"
                f"Kirim menfess anonim gratis via link di bio!\n"
                f"#stembayomenfess #menfess #songfess #stembayo"
            )

            try:
                # Posting ke Instagram via instagrapi
                res = publish_menfess_with_music(
                    images=images,
                    caption=caption,
                    music_query=music_query,
                )

                mark_job_posted(item_id, res["media_id"], res["url"])
                print(f"[OK] Sukses posting & update status ID {item_id} -> posted.")

                # Human Delay: Istirahat 3 menit antar postingan (default 180 detik)
                print(f"[Cooldown] Istirahat {POST_DELAY_SECONDS} detik (3 menit) sebelum post berikutnya...")
                time.sleep(POST_DELAY_SECONDS)

            except Exception as post_err:
                err_msg = str(post_err)[:250]
                err_lower = f"{type(post_err).__name__} {err_msg}".lower()
                print(f"[!] Gagal posting Instagram ID {item_id}: {err_msg}")

                if any(k in err_lower for k in IG_TEMP_RATE_LIMIT_KEYWORDS):
                    requeue_job(item_id)
                    print(f"[IG Guard] Terdeteksi rate limit sementara. Job {item_id} dikembalikan ke 'queued' & worker pause {IG_COOLDOWN_SECONDS // 60} menit...")
                    time.sleep(IG_COOLDOWN_SECONDS)
                elif any(k in err_lower for k in IG_SESSION_BLOCK_KEYWORDS):
                    mark_job_failed(item_id, f"IG Challenge/Login: {err_msg}")
                    print(f"[IG Guard] Terdeteksi Challenge/Login IG. Worker pause {IG_COOLDOWN_SECONDS // 60} menit...")
                    time.sleep(IG_COOLDOWN_SECONDS)
                else:
                    mark_job_failed(item_id, f"Gagal posting: {err_msg}")

        except KeyboardInterrupt:
            print("\n[i] Worker dihentikan oleh user.")
            break
        except Exception as e:
            print(f"[Worker Error] {e}")
            time.sleep(10)

if __name__ == "__main__":
    run_worker()
