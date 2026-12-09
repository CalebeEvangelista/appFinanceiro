package br.calebe.financeiro;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** Envelope do Financeiro: roda o app web (assets/www) num WebView, com microfone, câmera e arquivos. */
public class MainActivity extends Activity {

    private static final int ESCOLHER_ARQUIVO = 7;
    private static final int TIRAR_FOTO = 8;
    private static final int PEDIR_MIC = 11;
    private static final int PEDIR_CAMERA = 12;
    private static final int COR_BARRAS = 0xFF0A0A0A;

    /* O app abre por uma origem https interna (servida dos assets) para o Firebase funcionar
       e para o getUserMedia (que exige contexto seguro). */
    private static final String ORIGEM = "https://appassets.androidplatform.net/";
    private static final String INICIO = ORIGEM + "www/index.html";

    private WebView web;
    private ValueCallback<Uri[]> retornoArquivo;
    private WebChromeClient.FileChooserParams paramsPendentes;
    private PermissionRequest pedidoMic;
    private Uri fotoUri;

    @Override
    protected void onCreate(Bundle estado) {
        super.onCreate(estado);
        getWindow().setStatusBarColor(COR_BARRAS);
        getWindow().setNavigationBarColor(COR_BARRAS);
        apagarFotoTemporaria(); // sobra de uma sessão anterior, se houver

        web = new WebView(this);
        web.setBackgroundColor(COR_BARRAS);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);   // localStorage
        s.setDatabaseEnabled(true);     // IndexedDB (cache offline do Firestore)
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new Cliente());
        web.setWebChromeClient(new ClienteChrome());
        web.addJavascriptInterface(new Ponte(), "AndroidPonte");
        setContentView(web);
        if (estado != null) web.restoreState(estado);
        else web.loadUrl(INICIO);
    }

    private static final int PEDIR_NOTIF = 13;
    private boolean pediuNotif = false;

    private void pedirPermissaoNotificacao() {
        if (Build.VERSION.SDK_INT < 33 || pediuNotif) return;
        if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED) return;
        pediuNotif = true;
        runOnUiThread(new Runnable() {
            @Override public void run() { requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, PEDIR_NOTIF); }
        });
    }

    @Override
    protected void onDestroy() {
        if (isFinishing()) apagarFotoTemporaria();
        super.onDestroy();
    }

    // ---------------------------------------------------------------- navegação

    private class Cliente extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
            String url = req.getUrl().toString();
            if (url.startsWith(ORIGEM) || !req.isForMainFrame()) return false; // app e iframes (Firebase) ficam aqui
            abrirFora(req.getUrl());
            return true;
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView v, String url) {
            if (url.startsWith(ORIGEM)) return false;
            abrirFora(Uri.parse(url));
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
            String url = req.getUrl().toString();
            if (!url.startsWith(ORIGEM)) return null; // Firebase e demais: rede normal
            String caminho = req.getUrl().getPath();
            if (caminho == null || caminho.equals("/") || caminho.equals("/www/")) caminho = "/www/index.html";
            try {
                InputStream in = getAssets().open(caminho.substring(1));
                return new WebResourceResponse(tipo(caminho), "utf-8", in);
            } catch (Exception e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Nao encontrado",
                        null, new java.io.ByteArrayInputStream(new byte[0]));
            }
        }
    }

    /** Links externos (Telegram, e-mail, sites) abrem no app certo, fora do WebView. */
    private void abrirFora(Uri uri) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            aviso("Não há app para abrir este link.");
        }
    }

    private static String tipo(String c) {
        if (c.endsWith(".html")) return "text/html";
        if (c.endsWith(".js") || c.endsWith(".mjs")) return "application/javascript";
        if (c.endsWith(".css")) return "text/css";
        if (c.endsWith(".png")) return "image/png";
        if (c.endsWith(".jpg") || c.endsWith(".jpeg")) return "image/jpeg";
        if (c.endsWith(".svg")) return "image/svg+xml";
        if (c.endsWith(".ico")) return "image/x-icon";
        if (c.endsWith(".webmanifest")) return "application/manifest+json";
        if (c.endsWith(".json")) return "application/json";
        if (c.endsWith(".woff2")) return "font/woff2";
        if (c.endsWith(".wasm")) return "application/wasm";
        if (c.endsWith(".mp3")) return "audio/mpeg";
        return "application/octet-stream";
    }

    // ---------------------------------------------------------------- microfone, câmera e arquivos

    private boolean temPermissao(String p) {
        return checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED;
    }

    private String[] permissoesCamera() {
        if (Build.VERSION.SDK_INT >= 29) return new String[]{Manifest.permission.CAMERA};
        return new String[]{Manifest.permission.CAMERA, Manifest.permission.WRITE_EXTERNAL_STORAGE};
    }

    private class ClienteChrome extends WebChromeClient {
        /** getUserMedia({audio:true}): concede só o microfone, depois da permissão do Android. */
        @Override
        public void onPermissionRequest(PermissionRequest r) {
            boolean querAudio = false;
            for (String rec : r.getResources()) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(rec)) querAudio = true;
            }
            if (!querAudio) { r.deny(); return; }
            if (temPermissao(Manifest.permission.RECORD_AUDIO)) {
                r.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                return;
            }
            if (pedidoMic != null) pedidoMic.deny();
            pedidoMic = r;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, PEDIR_MIC);
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest r) {
            if (pedidoMic == r) pedidoMic = null;
        }

        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (retornoArquivo != null) retornoArquivo.onReceiveValue(null);
            retornoArquivo = cb;
            apagarFotoTemporaria(); // a foto anterior já foi lida pelo app
            if (p.isCaptureEnabled() && aceitaImagem(p)) {
                boolean ok = true;
                for (String perm : permissoesCamera()) ok &= temPermissao(perm);
                if (ok) {
                    abrirCamera(p);
                } else {
                    paramsPendentes = p;
                    requestPermissions(permissoesCamera(), PEDIR_CAMERA);
                }
            } else {
                abrirSeletor(p);
            }
            return true;
        }
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] res) {
        boolean ok = res.length > 0;
        for (int r : res) ok &= r == PackageManager.PERMISSION_GRANTED;
        if (req == PEDIR_MIC) {
            if (pedidoMic != null) {
                if (ok) pedidoMic.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                else { pedidoMic.deny(); aviso("Sem acesso ao microfone."); }
                pedidoMic = null;
            }
        } else if (req == PEDIR_CAMERA) {
            WebChromeClient.FileChooserParams p = paramsPendentes;
            paramsPendentes = null;
            if (retornoArquivo == null) return;
            if (ok) abrirCamera(p);
            else { aviso("Sem acesso à câmera. Escolha uma foto da galeria."); abrirSeletor(p); }
        }
    }

    private static List<String> tiposAceitos(WebChromeClient.FileChooserParams p) {
        List<String> tipos = new ArrayList<>();
        String[] lista = p == null ? null : p.getAcceptTypes();
        if (lista == null) return tipos;
        for (String bloco : lista) {
            if (bloco == null) continue;
            for (String t : bloco.split(",")) {
                t = t.trim().toLowerCase();
                if (t.isEmpty()) continue;
                if (t.startsWith(".")) {
                    String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(t.substring(1));
                    if (m == null) continue;
                    t = m;
                }
                if (!tipos.contains(t)) tipos.add(t);
            }
        }
        return tipos;
    }

    private static boolean aceitaImagem(WebChromeClient.FileChooserParams p) {
        List<String> tipos = tiposAceitos(p);
        if (tipos.isEmpty()) return true;
        for (String t : tipos) if (t.startsWith("image/") || t.equals("*/*")) return true;
        return false;
    }

    /** Câmera em resolução cheia: a foto vai direto para um Uri do MediaStore (sem FileProvider). */
    private void abrirCamera(WebChromeClient.FileChooserParams p) {
        try {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.MediaColumns.DISPLAY_NAME, "nota-" + System.currentTimeMillis() + ".jpg");
            cv.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg");
            if (Build.VERSION.SDK_INT >= 29)
                cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Financeiro");
            Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
            if (uri == null) throw new Exception("sem MediaStore");
            fotoUri = uri;
            lembrarFoto(uri);
            Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            i.putExtra(MediaStore.EXTRA_OUTPUT, uri);
            i.setClipData(ClipData.newRawUri("foto", uri));
            i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(i, TIRAR_FOTO);
        } catch (Exception e) {
            apagarFotoTemporaria();
            abrirSeletor(p); // sem câmera: cai no seletor normal
        }
    }

    /** Seletor de arquivos do sistema, respeitando o accept do input (PDF, imagem...). */
    private void abrirSeletor(WebChromeClient.FileChooserParams p) {
        try {
            Intent i = p != null ? p.createIntent() : new Intent(Intent.ACTION_GET_CONTENT);
            i.setAction(Intent.ACTION_GET_CONTENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            List<String> tipos = tiposAceitos(p);
            if (tipos.size() == 1) {
                i.setType(tipos.get(0));
            } else {
                i.setType("*/*");
                if (tipos.size() > 1) i.putExtra(Intent.EXTRA_MIME_TYPES, tipos.toArray(new String[0]));
            }
            if (p != null && p.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            startActivityForResult(Intent.createChooser(i, "Escolher arquivo"), ESCOLHER_ARQUIVO);
        } catch (Exception e) {
            entregar(null);
            aviso("Não consegui abrir o seletor de arquivos.");
        }
    }

    private void entregar(Uri[] r) {
        if (retornoArquivo != null) retornoArquivo.onReceiveValue(r);
        retornoArquivo = null;
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == ESCOLHER_ARQUIVO) {
            Uri[] r = null;
            if (res == RESULT_OK && data != null) {
                if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                    ClipData cd = data.getClipData();
                    r = new Uri[cd.getItemCount()];
                    for (int k = 0; k < r.length; k++) r[k] = cd.getItemAt(k).getUri();
                } else if (data.getData() != null) {
                    r = new Uri[]{data.getData()};
                }
            }
            entregar(r);
            return;
        }
        if (req == TIRAR_FOTO) {
            if (res == RESULT_OK && fotoUri != null && tamanho(fotoUri) > 0) {
                entregar(new Uri[]{fotoUri}); // apagada na próxima escolha ou ao fechar o app
            } else {
                apagarFotoTemporaria();
                entregar(null);
            }
            return;
        }
        super.onActivityResult(req, res, data);
    }

    private long tamanho(Uri uri) {
        try (AssetFileDescriptor fd = getContentResolver().openAssetFileDescriptor(uri, "r")) {
            return fd == null ? 0 : fd.getLength();
        } catch (Exception e) {
            return 0;
        }
    }

    private void lembrarFoto(Uri uri) {
        getSharedPreferences("app", MODE_PRIVATE).edit().putString("foto_temp", uri.toString()).apply();
    }

    /** Tira a foto temporária do MediaStore (galeria) depois que o app já a recebeu. */
    private void apagarFotoTemporaria() {
        String salva = getSharedPreferences("app", MODE_PRIVATE).getString("foto_temp", null);
        Uri alvo = fotoUri != null ? fotoUri : (salva != null ? Uri.parse(salva) : null);
        fotoUri = null;
        if (alvo != null) {
            try { getContentResolver().delete(alvo, null, null); } catch (Exception ignored) { }
        }
        if (salva != null) getSharedPreferences("app", MODE_PRIVATE).edit().remove("foto_temp").apply();
    }

    // ---------------------------------------------------------------- estado e botão voltar

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("(window.FinApp && window.FinApp.voltar && window.FinApp.voltar()) ? 'sim' : 'nao'",
                new RetornoVoltar());
    }

    private class RetornoVoltar implements ValueCallback<String> {
        @Override public void onReceiveValue(String r) {
            if (r == null || !r.contains("sim")) sair();
        }
    }

    @SuppressWarnings("deprecation")
    private void sair() {
        super.onBackPressed();
    }

    // ---------------------------------------------------------------- ponte com o app.js

    private Uri salvarDownloads(String texto, String nome, String mime) throws Exception {
        byte[] bytes = texto.getBytes(StandardCharsets.UTF_8);
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.MediaColumns.DISPLAY_NAME, nome);
            cv.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Financeiro");
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
            if (uri == null) throw new Exception("sem acesso");
            try (OutputStream os = getContentResolver().openOutputStream(uri)) { os.write(bytes); }
            return uri;
        }
        File dir = getExternalFilesDir(null);
        File f = new File(dir, nome);
        try (FileOutputStream os = new FileOutputStream(f)) { os.write(bytes); }
        return null;
    }

    private void aviso(String t) {
        runOnUiThread(new Aviso(t));
    }

    private class Aviso implements Runnable {
        private final String t;
        Aviso(String t) { this.t = t; }
        @Override public void run() { Toast.makeText(MainActivity.this, t, Toast.LENGTH_LONG).show(); }
    }

    private class Copiar implements Runnable {
        private final String texto;
        Copiar(String texto) { this.texto = texto; }
        @Override public void run() {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("Financeiro", texto));
        }
    }

    private class Compartilhar implements Runnable {
        private final String texto, nome, mime;
        Compartilhar(String texto, String nome, String mime) { this.texto = texto; this.nome = nome; this.mime = mime; }
        @Override public void run() {
            try {
                Intent i = new Intent(Intent.ACTION_SEND);
                if (mime != null && mime.startsWith("text/plain")) {
                    i.setType("text/plain");
                    i.putExtra(Intent.EXTRA_SUBJECT, nome);
                    i.putExtra(Intent.EXTRA_TEXT, texto);
                } else {
                    Uri uri = salvarDownloads(texto, nome, mime);
                    if (uri == null) { aviso("Arquivo salvo na pasta do app."); return; }
                    i.setType(mime);
                    i.putExtra(Intent.EXTRA_STREAM, uri);
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    aviso("Arquivo salvo em Downloads/Financeiro.");
                }
                startActivity(Intent.createChooser(i, "Enviar"));
            } catch (Exception e) {
                aviso("Não consegui compartilhar.");
            }
        }
    }

    /** Métodos chamados pelo app.js (window.AndroidPonte). */
    private class Ponte {
        /** Avisos (contas, parcelas, agenda) viram alarmes locais. Pede a permissão de notificação no Android 13+. */
        @JavascriptInterface
        public void agendarAvisos(String json) {
            try {
                Avisos.criarCanal(MainActivity.this);
                pedirPermissaoNotificacao();
                Avisos.agendar(MainActivity.this, json);
            } catch (Exception e) { /* lista inválida: mantém os alarmes antigos */ }
        }

        @JavascriptInterface
        public void pedirNotificacoes() {
            pedirPermissaoNotificacao();
        }

        @JavascriptInterface
        public void copiar(String texto) {
            runOnUiThread(new Copiar(texto));
        }

        @JavascriptInterface
        public void salvar(String texto, String nome, String mime) {
            try {
                salvarDownloads(texto, nome, mime);
                aviso("Salvo em Downloads/Financeiro/" + nome);
            } catch (Exception e) {
                aviso("Não consegui salvar o arquivo.");
            }
        }

        @JavascriptInterface
        public void compartilhar(String texto, String nome, String mime) {
            runOnUiThread(new Compartilhar(texto, nome, mime));
        }
    }
}
