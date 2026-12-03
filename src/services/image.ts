import { ImageResponse } from "@vercel/og";
import { CARD_FONTS } from "./fonts.js";

export interface SongCardMeta {
  title: string;
  artist: string;
  artwork?: string;
}

export interface RenderMenfessOptions {
  content: string;
  id: string;
  date?: string;
  handle?: string;
  song?: SongCardMeta | null;
}

export function isAllowedArtworkUrl(artworkUrl?: string): boolean {
  if (!artworkUrl) return false;
  try {
    const parsed = new URL(artworkUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "mzstatic.com" || host.endsWith(".mzstatic.com");
  } catch {
    return false;
  }
}

async function fetchArtworkDataUri(artworkUrl?: string): Promise<string | null> {
  if (!isAllowedArtworkUrl(artworkUrl)) return null;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(artworkUrl!, { signal: controller.signal, redirect: "error" });
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return `data:${contentType};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface RenderMenfessPhotoOptions {
  photoBuffer: Buffer;
  photoMime?: string;
  id: string;
  date?: string;
  handle?: string;
}

function buildTicketCardShell(opts: {
  id: string;
  dateStr: string;
  handle: string;
  bodyChildren: any[];
}) {
  const { id, dateStr, handle, bodyChildren } = opts;
  return {
    type: "div",
    props: {
      style: {
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "100%",
        backgroundColor: "#0d0914",
        backgroundImage: "radial-gradient(circle at 50% 0%, #261633 0%, #0d0914 75%)",
        color: "#f5f0fa",
        padding: "58px 66px",
        fontFamily: '"Chakra Petch", sans-serif',
      },
      children: [
        {
          type: "div",
          props: {
            style: {
              display: "flex",
              flexDirection: "column",
              flex: 1,
              backgroundColor: "#160f24",
              borderRadius: "36px",
              border: "3px solid #36224c",
              padding: "52px 52px 40px 52px",
              justifyContent: "space-between",
              position: "relative",
            },
            children: [
              // Top Row: Date + ID
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                  },
                  children: [
                    {
                      type: "span",
                      props: {
                        style: {
                          fontSize: "20px",
                          fontFamily: '"Silkscreen", monospace',
                          fontWeight: "700",
                          color: "#bef264",
                        },
                        children: dateStr,
                      },
                    },
                    {
                      type: "span",
                      props: {
                        style: {
                          fontSize: "18px",
                          fontFamily: '"Silkscreen", monospace',
                          fontWeight: "700",
                          color: "#9d8fa8",
                        },
                        children: `#${id.slice(0, 8)}`,
                      },
                    },
                  ],
                },
              },
              ...bodyChildren,
              // Dashed Ticket Divider + Side Notches + Footer
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    borderTop: "3px dashed #36224c",
                    paddingTop: "28px",
                    position: "relative",
                  },
                  children: [
                    {
                      type: "div",
                      props: {
                        style: {
                          position: "absolute",
                          left: "-74px",
                          top: "-22px",
                          width: "40px",
                          height: "40px",
                          borderRadius: "20px",
                          backgroundColor: "#0d0914",
                        },
                      },
                    },
                    {
                      type: "div",
                      props: {
                        style: {
                          position: "absolute",
                          right: "-74px",
                          top: "-22px",
                          width: "40px",
                          height: "40px",
                          borderRadius: "20px",
                          backgroundColor: "#0d0914",
                        },
                      },
                    },
                    {
                      type: "span",
                      props: {
                        style: {
                          fontSize: "24px",
                          fontFamily: '"Silkscreen", monospace',
                          fontWeight: "700",
                          color: "#f97316",
                        },
                        children: handle,
                      },
                    },
                    {
                      type: "span",
                      props: {
                        style: {
                          fontSize: "20px",
                          color: "#9d8fa8",
                        },
                        children: "Kirim pesan via link di bio",
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    },
  };
}

export async function generateMenfessImage(options: RenderMenfessOptions): Promise<Buffer> {
  const { content, id, handle = process.env.IG_HANDLE || "@fesstembayo", song } = options;
  const dateStr = options.date || new Date().toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  // Dynamic font sizing based on content length
  let fontSize = 46;
  if (content.length > 350) {
    fontSize = 32;
  } else if (content.length > 200) {
    fontSize = 38;
  } else if (content.length < 80) {
    fontSize = 58;
  }

  const bodyChildren: any[] = [];

  if (song && (song.title || song.artist)) {
    const artworkDataUri = await fetchArtworkDataUri(song.artwork);
    const coverVisual = artworkDataUri
      ? {
          type: "img",
          props: {
            src: artworkDataUri,
            style: {
              width: "236px",
              height: "236px",
              borderRadius: "20px",
              objectFit: "cover",
              border: "3px solid #36224c",
              position: "relative",
            },
          },
        }
      : {
          type: "div",
          props: {
            style: {
              width: "236px",
              height: "236px",
              borderRadius: "20px",
              backgroundColor: "#261633",
              border: "3px solid #36224c",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "78px",
              color: "#bef264",
              position: "relative",
            },
            children: "♫",
          },
        };

    bodyChildren.push({
      type: "div",
      props: {
        style: {
          display: "flex",
          alignItems: "center",
          gap: "34px",
          marginTop: "32px",
        },
        children: [
          {
            type: "div",
            props: {
              style: {
                display: "flex",
                position: "relative",
                width: "248px",
                height: "248px",
                flexShrink: 0,
              },
              children: [
                {
                  type: "div",
                  props: {
                    style: {
                      position: "absolute",
                      top: "12px",
                      left: "12px",
                      width: "236px",
                      height: "236px",
                      borderRadius: "20px",
                      backgroundColor: "#f97316",
                    },
                  },
                },
                coverVisual,
              ],
            },
          },
          {
            type: "div",
            props: {
              style: {
                display: "flex",
                flexDirection: "column",
                flex: 1,
                justifyContent: "center",
              },
              children: [
                {
                  type: "span",
                  props: {
                    style: {
                      fontSize: "22px",
                      fontFamily: '"Silkscreen", monospace',
                      color: "#9d8fa8",
                      fontWeight: "700",
                    },
                    children: "Lagu untukmu",
                  },
                },
                {
                  type: "span",
                  props: {
                    style: {
                      fontSize: "44px",
                      fontWeight: "700",
                      color: "#f5f0fa",
                      lineHeight: "1.18",
                      marginTop: "8px",
                      wordBreak: "break-word",
                    },
                    children: song.title || "Lagu",
                  },
                },
                {
                  type: "span",
                  props: {
                    style: {
                      fontSize: "30px",
                      fontWeight: "700",
                      color: "#bef264",
                      marginTop: "8px",
                      wordBreak: "break-word",
                    },
                    children: song.artist || "",
                  },
                },
              ],
            },
          },
        ],
      },
    });
  }

  bodyChildren.push({
    type: "div",
    props: {
      style: {
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        flex: 1,
        padding: "40px 4px",
      },
      children: [
        {
          type: "div",
          props: {
            style: {
              fontSize: `${fontSize}px`,
              lineHeight: "1.45",
              color: "#f5f0fa",
              fontWeight: "700",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            },
            children: content,
          },
        },
      ],
    },
  });

  const element: any = buildTicketCardShell({
    id,
    dateStr,
    handle,
    bodyChildren,
  });

  const imageResponse = new ImageResponse(element, {
    width: 1080,
    height: 1350,
    fonts: CARD_FONTS,
  });

  const arrayBuffer = await imageResponse.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

export async function generateMenfessPhotoImage(options: RenderMenfessPhotoOptions): Promise<Buffer> {
  const { photoBuffer, photoMime = "image/jpeg", id, handle = process.env.IG_HANDLE || "@fesstembayo" } = options;
  const dateStr = options.date || new Date().toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  const base64Data = photoBuffer.toString("base64");
  const imgSrc = `data:${photoMime};base64,${base64Data}`;

  const element: any = buildTicketCardShell({
    id,
    dateStr,
    handle,
    bodyChildren: [
      {
        type: "div",
        props: {
          style: {
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: "100%",
            flex: 1,
            padding: "28px 0",
            overflow: "hidden",
          },
          children: [
            {
              type: "img",
              props: {
                src: imgSrc,
                style: {
                  maxWidth: "100%",
                  maxHeight: "880px",
                  objectFit: "contain",
                  borderRadius: "20px",
                  border: "3px solid #36224c",
                },
              },
            },
          ],
        },
      },
    ],
  });

  const imageResponse = new ImageResponse(element, {
    width: 1080,
    height: 1350,
    fonts: CARD_FONTS,
  });

  const arrayBuffer = await imageResponse.arrayBuffer();
  return Buffer.from(arrayBuffer);
}
