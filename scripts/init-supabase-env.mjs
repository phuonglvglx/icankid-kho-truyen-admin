import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const outFile = path.resolve(process.cwd(), ".env.supabase");
const force = process.argv.includes("--force");

if (fs.existsSync(outFile) && !force) {
  console.log(
    `[init-supabase-env] ${outFile} đã tồn tại (dùng --force nếu muốn tạo mới toàn bộ khóa).`
  );
  process.exit(0);
}

function base64Url(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function signHs256Jwt(payload, secret) {
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64Url(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const sig = crypto
    .createHmac("sha256", secret)
    .update(data)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `${data}.${sig}`;
}

const postgresPassword = crypto.randomBytes(24).toString("hex");
const jwtSecret = crypto.randomBytes(32).toString("hex");
const iat = Math.floor(Date.now() / 1000);
const exp = iat + 60 * 60 * 24 * 365 * 10; // 10 years

const anonKey = signHs256Jwt(
  { role: "anon", iss: "supabase", iat, exp },
  jwtSecret
);
const serviceRoleKey = signHs256Jwt(
  { role: "service_role", iss: "supabase", iat, exp },
  jwtSecret
);
const codePepper = crypto.randomBytes(32).toString("base64");
const codeVaultKey = crypto.randomBytes(32).toString("base64");

const adminPort = process.env.ADMIN_PORT || "3100";
const supabasePort = process.env.SUPABASE_PORT || "8000";
const adminSiteUrl =
  process.env.ADMIN_SITE_URL || `http://localhost:${adminPort}`;
const publicSupabaseUrl =
  process.env.PUBLIC_SUPABASE_URL || `http://localhost:${supabasePort}`;
const publicReaderUrl =
  process.env.PUBLIC_READER_URL || "https://sanchoi.icankid.vn/thu-vien";
const allowedOrigins =
  process.env.ALLOWED_ORIGINS ||
  "https://sanchoi.icankid.vn,https://admin-truyen.icankid.vn,http://localhost:3099,http://localhost:3100";

const content = `# Tệp cấu hình Supabase Community + Admin CMS (ĐÃ BỊ .gitignore, TUYỆT ĐỐI KHÔNG COMMIT!)
# Tạo tự động bởi: node scripts/init-supabase-env.mjs
# LƯU Ý: Hãy sao lưu an toàn CODE_PEPPER và CODE_VAULT_KEY ngoài VPS!

# Cổng chạy Admin CMS & Supabase API Gateway (Kong)
ADMIN_PORT=${adminPort}
SUPABASE_PORT=${supabasePort}

# URL công khai của Admin, Supabase API và trang Vườn Cổ tích (Sân chơi)
ADMIN_SITE_URL=${adminSiteUrl}
PUBLIC_SUPABASE_URL=${publicSupabaseUrl}
PUBLIC_READER_URL=${publicReaderUrl}
VITE_DATA_SOURCE=supabase
VITE_SUPABASE_URL=${publicSupabaseUrl}

# CORS cho 9 Edge Functions: gồm CẢ domain Sân chơi (cho bé) và domain Admin (không dấu / cuối)
ALLOWED_ORIGINS=${allowedOrigins}

# Nạp sẵn 9 truyện mẫu (idempotent, đổi thành false nếu muốn DB trống hoàn toàn)
SUPABASE_SEED=true

# Bí mật nội bộ Supabase (tự sinh ngẫu nhiên)
POSTGRES_PASSWORD=${postgresPassword}
JWT_SECRET=${jwtSecret}
SUPABASE_ANON_KEY=${anonKey}
VITE_SUPABASE_ANON_KEY=${anonKey}
SUPABASE_SERVICE_ROLE_KEY=${serviceRoleKey}

# Bí mật riêng cho mã truy cập nhóm & két mã hóa AES-256-GCM (chỉ dùng trong supabase-functions)
CODE_PEPPER=${codePepper}
CODE_VAULT_KEY=${codeVaultKey}
`;

fs.writeFileSync(outFile, content, { mode: 0o600 });
console.log(`[init-supabase-env] Đã tạo ${outFile} (chmod 600).`);
console.log(`[init-supabase-env] ADMIN_SITE_URL      = ${adminSiteUrl}`);
console.log(`[init-supabase-env] PUBLIC_SUPABASE_URL = ${publicSupabaseUrl}`);
console.log(`[init-supabase-env] ALLOWED_ORIGINS     = ${allowedOrigins}`);
console.log(
  `[init-supabase-env] Lưu ý: Hãy sao lưu CODE_PEPPER và CODE_VAULT_KEY ở nơi an toàn!`
);
