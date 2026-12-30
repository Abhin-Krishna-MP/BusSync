package org.busync.driver;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public final class DriverMessagingService extends FirebaseMessagingService {
    private static final String CHANNEL = "busync-notices";

    @Override public void onNewToken(String token) {
        if (!Api.signedIn()) return;
        try {
            Api.request("/me/push-devices", "POST", Api.object("token", token, "platform", "android"));
        } catch (Exception ignored) {
            // Prompting for registration again from the inbox retries safely.
        }
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        if (!Api.signedIn() || (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Transport notices", NotificationManager.IMPORTANCE_DEFAULT));
        Intent intent = new Intent(this, MainActivity.class).putExtra("openNotices", true);
        PendingIntent open = PendingIntent.getActivity(this, 2, intent, PendingIntent.FLAG_IMMUTABLE);
        manager.notify(42, new Notification.Builder(this, CHANNEL).setContentTitle("Busync notice")
                .setContentText("Open your inbox to view the update.").setVisibility(Notification.VISIBILITY_PRIVATE)
                .setSmallIcon(android.R.drawable.ic_dialog_info).setAutoCancel(true).setContentIntent(open).build());
    }
}
