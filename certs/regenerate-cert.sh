#!/usr/bin/env bash
# ============================================================
#  重新生成热点自签证书（含 SAN）
#  用法：在 Git Bash 里执行  ./regenerate-cert.sh
#  为什么需要它：Chromium 58+ / Android / iOS 只认 SAN 做域名匹配，
#  旧证书只有 CN，客户端访问 www.wjx.cn / ai.changyan.com 会因
#  「证书名不匹配」被拦，无论用户是否点"继续访问"。
# ============================================================
set -euo pipefail
cd "$(dirname "$0")"

STAMP=$(date +%Y%m%d-%H%M%S)
mkdir -p "backup-$STAMP"
if [ -f cert.pem ]; then cp cert.pem "backup-$STAMP/"; fi
if [ -f key.pem ];  then cp key.pem  "backup-$STAMP/"; fi
echo "旧证书已备份到 certs/backup-$STAMP/"

CNF=$(mktemp)
cat > "$CNF" <<'EOF'
[req]
default_bits       = 2048
prompt             = no
default_md         = sha256
distinguished_name = dn
x509_extensions    = v3_ext

[dn]
CN = spark.changyan.com

[v3_ext]
basicConstraints     = critical, CA:TRUE
keyUsage             = critical, digitalSignature, keyEncipherment, keyCertSign
extendedKeyUsage     = serverAuth
subjectKeyIdentifier = hash
subjectAltName       = @alt_names

[alt_names]
DNS.1 = spark.changyan.com
DNS.2 = *.spark.changyan.com
DNS.3 = ai.changyan.com
DNS.4 = *.ai.changyan.com
DNS.5 = www.wjx.cn
DNS.6 = *.www.wjx.cn
DNS.7 = localhost
IP.1  = 192.168.137.1
IP.2  = 127.0.0.1
EOF

openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 3650 \
  -keyout key.pem -out cert.pem -config "$CNF" 2>/dev/null
rm -f "$CNF"

chmod 600 key.pem 2>/dev/null || true

echo ""
echo "=== 新证书 ==="
openssl x509 -in cert.pem -noout -subject -issuer -dates
echo ""
echo "=== SAN（关键：客户端靠它匹配域名） ==="
openssl x509 -in cert.pem -noout -ext subjectAltName
echo ""
echo "=== Key Usage / EKU ==="
openssl x509 -in cert.pem -noout -ext keyUsage,extendedKeyUsage
echo ""
echo "完成。服务需重启才会载入新证书。"
