package br.calebe.financeiro;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Notificações locais dos avisos (contas, parcelas a receber, agenda).
 * O app (app.js) calcula a lista e chama AndroidPonte.agendarAvisos(json); aqui cada item vira um alarme
 * do AlarmManager que, na hora, mostra a notificação. Abrir o app refaz a lista.
 */
public class Avisos extends BroadcastReceiver {

    static final String CANAL = "avisos";
    private static final String PREFS = "avisos";
    private static final String CHAVE_IDS = "ids";

    @Override
    public void onReceive(Context ctx, Intent i) {
        String titulo = i.getStringExtra("titulo");
        String texto = i.getStringExtra("texto");
        int id = i.getIntExtra("id", 1);
        criarCanal(ctx);
        Intent abrir = new Intent(ctx, MainActivity.class);
        abrir.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent toque = PendingIntent.getActivity(ctx, id, abrir, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(ctx, CANAL)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(titulo == null ? "Financeiro" : titulo)
                .setContentText(texto == null ? "" : texto)
                .setStyle(new Notification.BigTextStyle().bigText(texto == null ? "" : texto))
                .setContentIntent(toque)
                .setAutoCancel(true)
                .setColor(0xFFFFD100)
                .build();
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        try { nm.notify(id, n); } catch (SecurityException e) { /* sem permissão de notificação */ }
    }

    static void criarCanal(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm.getNotificationChannel(CANAL) == null) {
            NotificationChannel c = new NotificationChannel(CANAL, "Avisos de contas e recebimentos", NotificationManager.IMPORTANCE_DEFAULT);
            c.setDescription("Contas a vencer, parcelas a receber e agendamentos");
            nm.createNotificationChannel(c);
        }
    }

    private static PendingIntent alarme(Context ctx, int id, String titulo, String texto, boolean criar) {
        Intent i = new Intent(ctx, Avisos.class);
        i.putExtra("id", id);
        if (titulo != null) i.putExtra("titulo", titulo);
        if (texto != null) i.putExtra("texto", texto);
        int flags = PendingIntent.FLAG_IMMUTABLE | (criar ? PendingIntent.FLAG_UPDATE_CURRENT : PendingIntent.FLAG_NO_CREATE);
        return PendingIntent.getBroadcast(ctx, id, i, flags);
    }

    /** Troca todos os alarmes pelos da lista [{id, titulo, texto, quando (ms)}]. */
    static void agendar(Context ctx, String json) throws Exception {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONArray lista = new JSONArray(json); // valida antes de cancelar os antigos
        for (String s : p.getString(CHAVE_IDS, "").split(",")) {
            if (s.isEmpty()) continue;
            PendingIntent velho = alarme(ctx, Integer.parseInt(s), null, null, false);
            if (velho != null) { am.cancel(velho); velho.cancel(); }
        }
        StringBuilder ids = new StringBuilder();
        long agora = System.currentTimeMillis();
        for (int k = 0; k < lista.length() && k < 60; k++) {
            JSONObject o = lista.getJSONObject(k);
            long quando = o.getLong("quando");
            if (quando < agora) continue;
            int id = o.getString("id").hashCode() & 0x7fffffff;
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, quando, alarme(ctx, id, o.optString("titulo"), o.optString("texto"), true));
            if (ids.length() > 0) ids.append(',');
            ids.append(id);
        }
        p.edit().putString(CHAVE_IDS, ids.toString()).apply();
    }
}
