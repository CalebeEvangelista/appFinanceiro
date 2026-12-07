#!/usr/bin/env bash
# Gera o APK do Financeiro sem Gradle (aapt2 + javac + d8 + apksigner). Mesmo esquema do app de treino.
# Uso (Git Bash):  bash "H:/Meu Drive/APP FINANCEIRO/android/build.sh"
# A cada atualização do app, suba VERSAO_CODIGO e VERSAO_NOME abaixo.
# Ícones: www/icons/icon-1024.png (gerar de novo com: python "H:/Meu Drive/APP FINANCEIRO/android/icones.py").
set -euo pipefail

VERSAO_CODIGO=1
VERSAO_NOME="1.0"

AQUI="$(cd "$(dirname "$0")" && pwd)"
WWW="$AQUI/../www"
SDK="C:/Users/Calebe Evangelista/Android/sdk"
BT="$SDK/build-tools/37.0.0"            # o 34 quebra no d8 com o JDK 21
JAR="$SDK/platforms/android-34/android.jar"
B="C:/Users/Calebe Evangelista/Documents/Codex/financeiro-build"   # build fora do Google Drive
SAIDA="$AQUI/../Financeiro.apk"
KS="$AQUI/assinatura/financeiro.jks"
SENHA_ARQ="$AQUI/assinatura/senha.txt"
ALIAS=financeiro

rm -rf "$B" && mkdir -p "$B"/{res,assets,gen,classes,dex}
cp -r "$WWW" "$B/assets/www"
rm -f "$B/assets/www/sw.js" "$B/assets/www/icons/icon-1024.png"
[ -f "$B/assets/www/index.html" ] || echo "AVISO: www/index.html não existe; o APK abre sem tela."

echo "> ícones"
python - "$WWW/icons/icon-1024.png" "$B/res" <<'PY'
import sys, os
from PIL import Image
src, res = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("RGBA")
for pasta, px in {"mdpi":48,"hdpi":72,"xhdpi":96,"xxhdpi":144,"xxxhdpi":192}.items():
    d = os.path.join(res, "mipmap-" + pasta); os.makedirs(d, exist_ok=True)
    im.resize((px, px), Image.LANCZOS).save(os.path.join(d, "ic_launcher.png"))
# ícone adaptativo (Android 8+): fundo navy + frente com o "R$" na área segura
fg = Image.new("RGBA", (432, 432), (0, 0, 0, 0))
miolo = im.resize((300, 300), Image.LANCZOS)
fg.paste(miolo, (66, 66), miolo)
d = os.path.join(res, "drawable-nodpi"); os.makedirs(d, exist_ok=True)
fg.save(os.path.join(d, "ic_frente.png"))
d = os.path.join(res, "mipmap-anydpi-v26"); os.makedirs(d, exist_ok=True)
open(os.path.join(d, "ic_launcher.xml"), "w").write(
 '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
 '  <background android:drawable="@color/fundo_icone"/>\n  <foreground android:drawable="@drawable/ic_frente"/>\n</adaptive-icon>\n')
d = os.path.join(res, "values"); os.makedirs(d, exist_ok=True)
open(os.path.join(d, "cores.xml"), "w").write('<resources><color name="fundo_icone">#0B1F3A</color></resources>\n')
PY

echo "> recursos"
"$BT/aapt2.exe" compile --dir "$B/res" -o "$B/res.zip"
"$BT/aapt2.exe" link -o "$B/base.apk" -I "$JAR" --manifest "$AQUI/AndroidManifest.xml" \
  -A "$B/assets" --java "$B/gen" --min-sdk-version 26 --target-sdk-version 34 \
  --version-code "$VERSAO_CODIGO" --version-name "$VERSAO_NOME" "$B/res.zip"

echo "> java"
mapfile -t FONTES < <(find "$B/gen" "$AQUI/src" -name '*.java')
javac -nowarn -Xlint:-options -g --release 8 -classpath "$JAR" -encoding UTF-8 -d "$B/classes" "${FONTES[@]}"

echo "> dex"
(cd "$B/classes" && jar cf "$B/classes.jar" .)
java -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib "$JAR" --output "$B/dex" "$B/classes.jar"

echo "> empacotar"
python - "$B/base.apk" "$B/dex/classes.dex" "$B/completo.apk" <<'PY'
import sys, zipfile
# zip novo (sem anexar ao antigo): mantém resources.arsc sem compressão, como o Android exige
with zipfile.ZipFile(sys.argv[1]) as src, zipfile.ZipFile(sys.argv[3], "w") as dst:
    for info in src.infolist():
        novo = zipfile.ZipInfo(info.filename, date_time=(2026, 1, 1, 0, 0, 0))
        novo.compress_type = info.compress_type
        novo.external_attr = info.external_attr
        dst.writestr(novo, src.read(info.filename))
    dex = zipfile.ZipInfo("classes.dex", date_time=(2026, 1, 1, 0, 0, 0))
    dex.compress_type = zipfile.ZIP_DEFLATED
    dst.writestr(dex, open(sys.argv[2], "rb").read())
PY
"$BT/zipalign.exe" -p -f 4 "$B/completo.apk" "$B/alinhado.apk"
"$BT/zipalign.exe" -c -p 4 "$B/alinhado.apk"

echo "> assinar"
mkdir -p "$AQUI/assinatura"
if [ ! -f "$KS" ]; then
  python -c "import secrets; print(secrets.token_urlsafe(24))" > "$SENHA_ARQ"
  keytool -genkeypair -keystore "$KS" -alias "$ALIAS" -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$(cat "$SENHA_ARQ")" -keypass "$(cat "$SENHA_ARQ")" -dname "CN=Financeiro" >/dev/null 2>&1
fi
java -jar "$BT/lib/apksigner.jar" sign --ks "$KS" --ks-key-alias "$ALIAS" --ks-pass "pass:$(cat "$SENHA_ARQ")" \
  --out "$SAIDA" "$B/alinhado.apk"
java -jar "$BT/lib/apksigner.jar" verify "$SAIDA"
rm -f "$SAIDA.idsig"
echo "OK: $SAIDA ($(du -k "$SAIDA" | cut -f1) KB)"
