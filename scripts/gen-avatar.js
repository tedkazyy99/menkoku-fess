import fs from "fs";

const b64 = fs.readFileSync("public/avatar.png").toString("base64");
const dataUri = `data:image/png;base64,${b64}`;
const out = `// Auto-generated avatar data URI for Stembayo Menfess logo
export const STEMBAYO_AVATAR_DATA_URI = "${dataUri}";
`;

fs.writeFileSync("src/services/avatar.ts", out, "utf8");
console.log("src/services/avatar.ts generated successfully! Size:", out.length);

