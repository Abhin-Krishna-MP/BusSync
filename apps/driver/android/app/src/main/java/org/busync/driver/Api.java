package org.busync.driver;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

final class Api {
    private static String endpoint;
    private static String access;
    private static String refresh;

    static JSONObject object(Object... entries) throws JSONException {
        JSONObject value = new JSONObject();
        for (int index = 0; index < entries.length; index += 2) {
            value.put((String) entries[index], entries[index + 1]);
        }
        return value;
    }

    static synchronized JSONObject login(String origin, String email, String password) throws Exception {
        URI uri = new URI(origin);
        String scheme = uri.getScheme();
        String host = uri.getHost();
        boolean local = "127.0.0.1".equals(host) || "localhost".equals(host) || "10.0.2.2".equals(host);
        if (host == null || uri.getRawUserInfo() != null || uri.getRawQuery() != null ||
                uri.getRawFragment() != null || !uri.getPath().matches("/?(api/v1/?)?") ||
                !("https".equals(scheme) || (local && "http".equals(scheme)))) {
            throw new IOException("Enter the HTTPS API origin, or a local debug origin.");
        }
        endpoint = scheme + "://" + uri.getRawAuthority() + "/api/v1";
        access = null;
        refresh = null;
        JSONObject result = (JSONObject) send("/auth/login", "POST",
                object("client", "native", "email", email, "password", password), false, null);
        if (!result.has("challenge")) accept(result);
        return result;
    }

    static synchronized void completeMfa(String challenge, String code) throws Exception {
        accept((JSONObject) send("/auth/mfa", "POST", object("challenge", challenge, "code", code), false, null));
    }

    private static void accept(JSONObject session) throws Exception {
        String roles = session.getJSONObject("principal").getJSONArray("roles").toString();
        if (!roles.contains("\"driver\"")) throw new IOException("Use an approved driver account.");
        access = session.getString("accessToken");
        refresh = session.getString("refreshToken");
    }

    static synchronized boolean signedIn() {
        return access != null;
    }

    static synchronized void logout() throws Exception {
        try {
            if (refresh != null) send("/auth/logout", "POST", object("refreshToken", refresh), false, null);
        } finally {
            access = null;
            refresh = null;
        }
    }

    static synchronized Object request(String path, String method, Object payload) throws Exception {
        if (access == null) throw new Failure(401, "Sign in to continue.");
        String key = "POST".equals(method) ? UUID.randomUUID().toString() : null;
        try {
            return send(path, method, payload, true, key);
        } catch (Failure failure) {
            if (failure.status != 401 || refresh == null) throw failure;
            try {
                accept((JSONObject) send("/auth/refresh", "POST", object("refreshToken", refresh), false, null));
            } catch (Failure rejected) {
                if (rejected.status == 401 || rejected.status == 403) {
                    access = null;
                    refresh = null;
                }
                throw rejected;
            }
            return send(path, method, payload, true, key);
        }
    }

    private static Object send(String path, String method, Object payload, boolean authenticated,
                               String idempotencyKey) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) URI.create(endpoint + path).toURL().openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(8000);
            connection.setRequestMethod(method);
            connection.setRequestProperty("Accept", "application/json");
            if (authenticated) connection.setRequestProperty("Authorization", "Bearer " + access);
            if (idempotencyKey != null) connection.setRequestProperty("Idempotency-Key", idempotencyKey);
            if (payload != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                try (var output = connection.getOutputStream()) {
                    output.write(payload.toString().getBytes(StandardCharsets.UTF_8));
                }
            }
            int status = connection.getResponseCode();
            var stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
            if (stream == null) throw new Failure(status, "The server could not complete the request.");
            try (stream) {
                var buffer = new java.io.ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                int count;
                while ((count = stream.read(chunk)) != -1) {
                    if (buffer.size() + count > 1_048_576) throw new IOException("Response is too large.");
                    buffer.write(chunk, 0, count);
                }
                byte[] bytes = buffer.toByteArray();
                JSONObject envelope = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
                if (status >= 200 && status < 300) return envelope.opt("data");
                JSONObject error = envelope.optJSONObject("error");
                throw new Failure(status, error == null ? "Request failed." : error.optString("message", "Request failed."));
            }
        } finally {
            connection.disconnect();
        }
    }

    static final class Failure extends IOException {
        final int status;

        Failure(int status, String message) {
            super(message);
            this.status = status;
        }
    }
}
