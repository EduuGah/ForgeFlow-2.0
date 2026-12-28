package app.forgeflow;

import android.app.Activity;
import android.os.CancellationSignal;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException;
import androidx.credentials.exceptions.GetCredentialUnsupportedException;
import androidx.credentials.exceptions.NoCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;

/**
 * Native Google Sign-In through Android Credential Manager (web/lib/native.ts):
 * opens the system account picker sheet and returns an ID token + raw nonce
 * for Supabase (signInWithIdToken), avoiding the in-app browser redirect flow.
 */
@CapacitorPlugin(name = "GoogleAuth")
public class GoogleAuthPlugin extends Plugin {

    private static final SecureRandom RANDOM = new SecureRandom();

    @PluginMethod
    public void signIn(PluginCall call) {
        String serverClientId = call.getString("serverClientId");
        if (serverClientId == null || serverClientId.trim().isEmpty()) {
            call.reject("serverClientId ausente.", "INVALID_ARGUMENT");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Atividade Android indisponível.", "UNAVAILABLE");
            return;
        }

        String rawNonce = randomHex(32);
        String hashedNonce;
        try {
            hashedNonce = sha256Hex(rawNonce);
        } catch (NoSuchAlgorithmException e) {
            call.reject("Falha ao preparar o login.", "INTERNAL_ERROR", e);
            return;
        }

        GetSignInWithGoogleOption option = new GetSignInWithGoogleOption.Builder(serverClientId.trim())
            .setNonce(hashedNonce)
            .build();

        GetCredentialRequest request = new GetCredentialRequest.Builder()
            .addCredentialOption(option)
            .build();

        activity.runOnUiThread(() -> {
            CredentialManager credentialManager = CredentialManager.create(activity);
            credentialManager.getCredentialAsync(
                activity,
                request,
                new CancellationSignal(),
                ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(@NonNull GetCredentialResponse response) {
                        Credential credential = response.getCredential();
                        if (
                            !(credential instanceof CustomCredential) ||
                            !GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())
                        ) {
                            call.reject("Tipo de credencial inesperado.", "UNEXPECTED_CREDENTIAL");
                            return;
                        }
                        try {
                            GoogleIdTokenCredential googleCredential = GoogleIdTokenCredential.createFrom(
                                ((CustomCredential) credential).getData()
                            );
                            JSObject result = new JSObject();
                            result.put("idToken", googleCredential.getIdToken());
                            result.put("nonce", rawNonce);
                            call.resolve(result);
                        } catch (Exception e) {
                            call.reject("Não foi possível ler a credencial do Google.", "PARSE_ERROR", e);
                        }
                    }

                    @Override
                    public void onError(@NonNull GetCredentialException e) {
                        if (e instanceof GetCredentialCancellationException) {
                            call.reject("Login cancelado.", "CANCELED", e);
                            return;
                        }
                        if (
                            e instanceof GetCredentialUnsupportedException ||
                            e instanceof GetCredentialProviderConfigurationException
                        ) {
                            call.reject(
                                e.getMessage() != null
                                    ? e.getMessage()
                                    : "Login nativo indisponível neste aparelho.",
                                "UNSUPPORTED",
                                e
                            );
                            return;
                        }
                        if (e instanceof NoCredentialException) {
                            call.reject(
                                e.getMessage() != null
                                    ? e.getMessage()
                                    : "Nenhuma conta Google disponível neste aparelho.",
                                "NO_CREDENTIAL",
                                e
                            );
                            return;
                        }
                        call.reject(
                            e.getMessage() != null ? e.getMessage() : "Falha ao entrar com o Google.",
                            "FAILED",
                            e
                        );
                    }
                }
            );
        });
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            CredentialManager credentialManager = CredentialManager.create(activity);
            credentialManager.clearCredentialStateAsync(
                new ClearCredentialStateRequest(),
                new CancellationSignal(),
                ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<Void, ClearCredentialException>() {
                    @Override
                    public void onResult(Void result) {
                        call.resolve();
                    }

                    @Override
                    public void onError(@NonNull ClearCredentialException e) {
                        call.resolve();
                    }
                }
            );
        });
    }

    private static String randomHex(int byteCount) {
        byte[] bytes = new byte[byteCount];
        RANDOM.nextBytes(bytes);
        return toHex(bytes);
    }

    private static String sha256Hex(String input) throws NoSuchAlgorithmException {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        return toHex(digest.digest(input.getBytes(StandardCharsets.UTF_8)));
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }
}
