package org.busync.driver;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.UUID;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private final java.util.concurrent.ExecutorService network = Executors.newSingleThreadExecutor();
    private LinearLayout content;
    private TextView status;
    private String device;
    private JSONObject pendingTrip;
    private boolean busy;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        var preferences = getSharedPreferences("driver", MODE_PRIVATE);
        device = preferences.getString("device", "");
        if (device.isEmpty()) {
            device = UUID.randomUUID().toString();
            preferences.edit().putString("device", device).apply();
        }
        if (Api.signedIn() && getIntent().getBooleanExtra("openNotices", false)) notices();
        else if (Api.signedIn()) journeys();
        else signIn();
    }

    private void screen(String title) {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int padding = Math.round(24 * getResources().getDisplayMetrics().density);
        content.setPadding(padding, padding * 2, padding, padding);
        scroll.addView(content);
        setContentView(scroll);
        TextView heading = text(title);
        heading.setTextSize(29);
        if (Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
        status = text("");
        status.setAccessibilityLiveRegion(TextView.ACCESSIBILITY_LIVE_REGION_POLITE);
    }

    private TextView text(String value) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(17);
        view.setPadding(0, 12, 0, 12);
        content.addView(view);
        return view;
    }

    private EditText field(String label, int inputType) {
        EditText view = new EditText(this);
        view.setId(android.view.View.generateViewId());
        text(label).setLabelFor(view.getId());
        view.setInputType(inputType);
        content.addView(view, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));
        return view;
    }

    private void button(String label, Runnable action) {
        Button button = new Button(this);
        button.setText(label);
        button.setMinHeight(56);
        button.setOnClickListener(view -> { if (!busy) action.run(); });
        content.addView(button);
    }

    interface Work<T> { T run() throws Exception; }
    interface Success<T> { void accept(T result); }

    private <T> void work(Work<T> task, Success<T> success) {
        if (busy) return;
        busy = true;
        status.setText("Connecting…");
        network.execute(() -> {
            try {
                T result = task.run();
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    busy = false;
                    status.setText("");
                    success.accept(result);
                });
            } catch (Exception failure) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    busy = false;
                    if (failure instanceof Api.Failure && ((Api.Failure) failure).status == 401 && !Api.signedIn()) {
                        stopService(new Intent(this, TrackingService.class));
                        signIn();
                    }
                    status.setText(failure instanceof Api.Failure ? failure.getMessage() :
                            "Connection or server response unavailable. Retry when safely parked.");
                });
            }
        });
    }

    private void signIn() {
        screen("Busync Driver");
        EditText origin = field("Busync API origin", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        origin.setText(getSharedPreferences("driver", MODE_PRIVATE).getString("origin", ""));
        EditText email = field("Email", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        EditText password = field("Password", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        button("Sign in", () -> {
            String destination = origin.getText().toString().trim();
            String address = email.getText().toString().trim();
            String secret = password.getText().toString();
            password.setText("");
            work(() -> Api.login(destination, address, secret), session -> {
                getSharedPreferences("driver", MODE_PRIVATE).edit().putString("origin", destination).apply();
                if (session.has("challenge")) {
                    screen("Account verification");
                    if (session.has("setupSecret")) text("Authenticator setup key: " + session.optString("setupSecret"));
                    EditText code = field("Six-digit code", InputType.TYPE_CLASS_NUMBER);
                    button("Verify", () -> {
                        String value = code.getText().toString();
                        work(() -> { Api.completeMfa(session.getString("challenge"), value); return true; }, ok -> journeys());
                    });
                    button("Back to sign in", this::signIn);
                } else journeys();
            });
        });
    }

    private void journeys() {
        screen("Assigned journeys");
        text("Park safely before using trip controls.");
        button("Refresh journeys", this::journeys);
        button("Notices", this::notices);
        button("Sign out", () -> {
            if (TrackingService.isSharing()) {
                status.setText("End location sharing before signing out.");
                return;
            }
            work(() -> { Api.logout(); return true; }, done -> signIn());
        });
        LocalDate serviceDate = LocalDate.now(ZoneId.of("Asia/Kolkata"));
        work(() -> (JSONArray) Api.request("/trips?date=" + serviceDate + "&limit=100", "GET", null), rows -> {
            if (rows.length() == 0) text("No assigned journeys today.");
            for (int index = 0; index < rows.length(); index++) {
                JSONObject trip = rows.optJSONObject(index);
                if (trip == null) continue;
                button(trip.optString("direction") + " · " + trip.optString("status").replace('_', ' '),
                        () -> loadTrip(trip.optString("id")));
            }
        });
    }

    private void loadTrip(String id) {
        work(() -> (JSONObject) Api.request("/trips/" + id, "GET", null), this::showTrip);
    }

    private void showTrip(JSONObject trip) {
        String id = trip.optString("id");
        String path = "/trips/" + id;
        String state = trip.optString("status");
        screen(trip.optString("direction") + " journey");
        text(trip.optString("serviceDate") + " · " + state.replace('_', ' '));
        button("Back to journeys", this::journeys);
        button("Refresh trip", () -> loadTrip(id));
        button("Passenger manifest", () -> manifest(trip));
        if ("ready".equals(state)) {
            button("Start trip and share location", () -> parked(() -> permissions(trip)));
        }
        if ("in_progress".equals(state)) {
            if (!TrackingService.isSharing()) {
                button("Resume location sharing", () -> parked(() -> permissions(trip)));
            } else {
                text("Location sharing is active. Check the system notification for connectivity.");
                button("Pause location sharing on this phone", () -> parked(() -> {
                    stopService(new Intent(this, TrackingService.class));
                    status.setText("Location sharing paused. The trip is still active.");
                    button("Resume location sharing", () -> permissions(trip));
                }));
            }
            button("End trip", () -> parked(() -> work(
                    () -> (JSONObject) Api.request(path + "/end", "POST", new JSONObject()),
                    updated -> {
                        stopService(new Intent(this, TrackingService.class));
                        getSharedPreferences("tracking", MODE_PRIVATE).edit().clear().apply();
                        showTrip(updated);
                    })));
            button("Report breakdown to transport staff", () -> parked(() -> work(
                    () -> Api.request(path + "/disruptions", "POST",
                            Api.object("kind", "breakdown", "reason", "Driver reported a breakdown while parked")),
                    result -> status.setText("Breakdown reported. Contact transport staff for next steps."))));
            JSONObject route = trip.optJSONObject("route");
            JSONArray stops = route == null ? null : route.optJSONArray("stops");
            if (stops != null) for (int index = 0; index < stops.length(); index++) {
                JSONObject stop = stops.optJSONObject(index);
                int sequence = index + 1;
                JSONObject recorded = trip.optJSONObject("stops");
                if (stop == null || (recorded != null && recorded.has(String.valueOf(sequence)))) continue;
                button("Arrived at " + stop.optString("name"), () -> parked(() -> work(
                        () -> (JSONObject) Api.request(path + "/stops/" + sequence + "/arrive", "POST",
                                Api.object("reason", "Driver confirmed arrival")),
                        this::showTrip)));
                break;
            }
        }
        button("Contact transport staff", () -> parked(this::support));
    }

    private void permissions(JSONObject trip) {
        pendingTrip = trip;
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, 1);
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 2);
            return;
        }
        if (!getSystemService(android.location.LocationManager.class).isProviderEnabled(android.location.LocationManager.GPS_PROVIDER)) {
            status.setText("Enable GPS in Android Settings before starting.");
            return;
        }
        startSharing(trip);
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code == 3) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) enablePush();
            else status.setText("Notifications are disabled in Android Settings.");
            return;
        }
        if (pendingTrip == null) return;
        if (results.length == 0 || results[0] != PackageManager.PERMISSION_GRANTED) {
            status.setText("Precise location and notifications are required for visible location sharing.");
            return;
        }
        permissions(pendingTrip);
    }

    private void startSharing(JSONObject trip) {
        if (trip.has("trackingSessionId")) {
            launchService(trip);
            return;
        }
        String path = "/trips/" + trip.optString("id") + "/start";
        work(() -> (JSONObject) Api.request(path, "POST", Api.object("deviceId", device)), this::launchService);
    }

    private void launchService(JSONObject trip) {
        try {
            startForegroundService(new Intent(this, TrackingService.class)
                    .putExtra("trip", trip.optString("id")).putExtra("session", trip.optString("trackingSessionId")));
            showTrip(trip);
            status.setText("Starting location sharing. Check the Android notification.");
        } catch (RuntimeException failure) {
            status.setText("Unable to start GPS. Open the trip while parked and retry sharing.");
        }
    }

    private void parked(Runnable action) {
        new AlertDialog.Builder(this).setTitle("Confirm you are safely parked")
                .setMessage("Use these controls only while safely stopped.")
                .setNegativeButton("Cancel", null).setPositiveButton("I am parked", (dialog, choice) -> action.run()).show();
    }

    private void manifest(JSONObject trip) {
        String path = "/trips/" + trip.optString("id") + "/manifest";
        work(() -> (JSONObject) Api.request(path, "GET", null), result -> {
            screen("Passenger manifest");
            button("Back to trip", () -> showTrip(trip));
            JSONArray rows = result.optJSONArray("rows");
            if (rows == null || rows.length() == 0) text("No passengers are listed.");
            if (rows == null) return;
            for (int index = 0; index < rows.length(); index++) {
                JSONObject row = rows.optJSONObject(index);
                if (row == null) continue;
                text(row.optString("name") + " · " + row.optString("leaveState").replace('_', ' ') +
                        " · " + row.optString("boardingState").replace('_', ' '));
                if ("in_progress".equals(trip.optString("status")) && !result.optBoolean("finalized")) {
                    button("Confirm boarded", () -> boarding(path, trip, row, "boarded"));
                    button("Mark not boarded", () -> boarding(path, trip, row, "not_boarded"));
                }
            }
        });
    }

    private void boarding(String path, JSONObject trip, JSONObject row, String state) {
        parked(() -> work(() -> Api.request(path + "/" + row.optString("studentId"), "PATCH",
                Api.object("boardingState", state, "version", row.optInt("version"), "reason", "Driver confirmed attendance")),
                updated -> manifest(trip)));
    }

    private void notices() {
        work(() -> (JSONArray) Api.request("/me/notifications", "GET", null), rows -> {
            screen("Transport notices");
            button("Back to journeys", this::journeys);
            if (!com.google.firebase.FirebaseApp.getApps(this).isEmpty()) {
                button("Enable device notifications", this::enablePush);
            }
            if (rows.length() == 0) text("No notices.");
            for (int index = 0; index < rows.length(); index++) {
                JSONObject row = rows.optJSONObject(index);
                if (row == null) continue;
                text(row.optString("title") + "\n" + row.optString("message"));
                if (row.isNull("readAt")) button("Mark as read", () -> work(
                        () -> Api.request("/me/notifications/" + row.optString("id") + "/read", "PATCH", new JSONObject()),
                        result -> notices()));
            }
        });
    }

    private void enablePush() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 3);
            return;
        }
        com.google.firebase.messaging.FirebaseMessaging.getInstance().getToken().addOnCompleteListener(this, task -> {
            if (!task.isSuccessful()) {
                status.setText("Couldn't register this phone for notifications.");
                return;
            }
            work(() -> Api.request("/me/push-devices", "POST",
                            Api.object("token", task.getResult(), "platform", "android")),
                    saved -> status.setText("Phone registered for Busync notifications."));
        });
    }

    private void support() {
        work(() -> (JSONObject) Api.request("/institution", "GET", null), contacts -> {
            screen("Transport contact");
            button("Back to journeys", this::journeys);
            String phone = contacts.optString("phone");
            String email = contacts.optString("supportEmail");
            if (phone.isEmpty() && email.isEmpty()) text("Use your college’s published transport contact.");
            if (!phone.isEmpty()) text(phone);
            if (!email.isEmpty()) text(email);
            text("For immediate danger, follow your institution’s emergency procedure.");
        });
    }

    @Override public void onDestroy() {
        network.shutdownNow();
        super.onDestroy();
    }
}
