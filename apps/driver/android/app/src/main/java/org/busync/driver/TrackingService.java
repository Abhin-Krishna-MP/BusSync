package org.busync.driver;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.IBinder;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.security.KeyStore;
import java.time.Instant;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

public final class TrackingService extends Service implements LocationListener {
    private static final String CHANNEL = "busync-location";
    private static final String KEY = "busync-queued-fixes";
    private static volatile boolean sharing;
    private ScheduledExecutorService worker;
    private LocationManager locations;
    private String trip;
    private String session;
    private String device;
    private JSONArray queue = new JSONArray();
    private long sequence;

    static boolean isSharing() { return sharing; }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || !Api.signedIn() || intent.getStringExtra("session") == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (worker != null) return START_NOT_STICKY;
        trip = intent.getStringExtra("trip");
        session = intent.getStringExtra("session");
        device = getSharedPreferences("driver", MODE_PRIVATE).getString("device", "");
        getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "Trip location sharing", NotificationManager.IMPORTANCE_LOW));
        startForeground(41, notification("Sharing location during the active trip"));
        sharing = true;
        worker = Executors.newSingleThreadScheduledExecutor();
        worker.execute(this::restore);
        worker.scheduleWithFixedDelay(this::upload, 0, 15, TimeUnit.SECONDS);
        locations = getSystemService(LocationManager.class);
        try {
            locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, 12_000, 0, this);
        } catch (IllegalArgumentException | SecurityException failure) {
            getSystemService(NotificationManager.class).notify(41, notification("Enable precise location in Android Settings"));
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private Notification notification(String message) {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL).setContentTitle("Busync Driver")
                .setContentText(message).setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setOngoing(true).setContentIntent(open).build();
    }

    @Override public void onLocationChanged(Location location) {
        if (!location.hasAccuracy() || location.getAccuracy() > 100 || worker == null || worker.isShutdown()) return;
        worker.execute(() -> {
            try {
                sequence = Math.max(sequence + 1, System.currentTimeMillis());
                JSONObject record = Api.object("sessionId", session, "deviceId", device,
                        "sequence", sequence, "capturedAt", Instant.ofEpochMilli(location.getTime()).toString(),
                        "latitude", location.getLatitude(), "longitude", location.getLongitude(),
                        "accuracy", location.getAccuracy());
                if (location.hasSpeed() && location.getSpeed() <= 60) record.put("speed", location.getSpeed());
                prune();
                if (queue.length() >= 150) queue.remove(0);
                queue.put(record);
                persist();
            } catch (Exception failure) {
                getSystemService(NotificationManager.class).notify(41, notification("GPS is active. Offline storage is unavailable."));
            }
        });
    }

    @Override public void onProviderEnabled(String provider) { }
    @Override public void onProviderDisabled(String provider) {
        getSystemService(NotificationManager.class).notify(41, notification("GPS is disabled. Enable location to share your position."));
    }
    @Override public void onStatusChanged(String provider, int status, Bundle extras) { }

    private void prune() {
        Instant cutoff = Instant.now().minusSeconds(3600);
        while (queue.length() > 0 && Instant.parse(queue.optJSONObject(0).optString("capturedAt")).isBefore(cutoff)) {
            queue.remove(0);
        }
    }

    private void upload() {
        try {
            prune();
            if (queue.length() == 0) {
                JSONObject current = (JSONObject) Api.request("/trips/" + trip, "GET", null);
                if (!session.equals(current.optString("trackingSessionId"))) stopSelf();
                return;
            }
            JSONArray batch = new JSONArray();
            int count = Math.min(queue.length(), 40);
            for (int index = 0; index < count; index++) batch.put(queue.get(index));
            Api.request("/trips/" + trip + "/location", "POST", batch);
            for (int index = 0; index < count; index++) queue.remove(0);
            persist();
            if (sharing) getSystemService(NotificationManager.class).notify(41, notification("Sharing location during the active trip"));
        } catch (Api.Failure failure) {
            if (failure.status == 401 || failure.status == 403 || failure.status == 404 || failure.status == 409) {
                queue = new JSONArray();
                getSharedPreferences("tracking", MODE_PRIVATE).edit().clear().apply();
                stopSelf();
            } else offline();
        } catch (Exception failure) {
            offline();
        }
    }

    private void offline() {
        if (sharing) getSystemService(NotificationManager.class).notify(41, notification("Connection unavailable. Recent GPS fixes are queued."));
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY)) return (SecretKey) store.getKey(KEY, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    private void persist() throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        cipher.updateAAD(session.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        byte[] encrypted = cipher.doFinal(queue.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        getSharedPreferences("tracking", MODE_PRIVATE).edit()
                .putString("session", session).putLong("sequence", sequence)
                .putString("queue", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + "." +
                        Base64.encodeToString(encrypted, Base64.NO_WRAP)).apply();
    }

    private void restore() {
        var preferences = getSharedPreferences("tracking", MODE_PRIVATE);
        if (!session.equals(preferences.getString("session", ""))) {
            preferences.edit().clear().apply();
            return;
        }
        try {
            sequence = preferences.getLong("sequence", 0);
            String[] stored = preferences.getString("queue", "").split("\\.", 2);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(stored[0], Base64.NO_WRAP)));
            cipher.updateAAD(session.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            queue = new JSONArray(new String(cipher.doFinal(Base64.decode(stored[1], Base64.NO_WRAP)),
                    java.nio.charset.StandardCharsets.UTF_8));
            prune();
        } catch (Exception failure) {
            preferences.edit().clear().apply();
            queue = new JSONArray();
        }
    }

    @Override public void onDestroy() {
        sharing = false;
        if (locations != null) locations.removeUpdates(this);
        if (worker != null) worker.shutdownNow();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
