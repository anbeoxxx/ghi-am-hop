// Lấy từ JemRec (github.com/jemcik/JemRec, commit adb3a40, Apache-2.0), đã rút gọn và đổi tên cho GAH Online.
package vn.stan.ghiamhop.tap

import android.content.Context
import android.util.Log
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder
import java.io.ByteArrayInputStream
import java.io.File
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.cert.Certificate
import java.security.cert.CertificateFactory
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Date
import javax.security.auth.x500.X500Principal

internal class AdbIdentity private constructor(
    val privateKey: PrivateKey,
    val certificate: Certificate,
) {
    companion object {
        private const val TAG = "GAHOnline"
        private const val KEY_FILE = "adb_private_key.der"
        private const val CERT_FILE = "adb_certificate.der"

        private const val KEY_SIZE = 2048
        private const val SUBJECT = "CN=GAH Online"

        private const val SIGNATURE_ALGORITHM = "SHA256withRSA"

        private const val THIRTY_YEARS_MS = 30L * 365 * 24 * 60 * 60 * 1000

        @Volatile
        private var cached: AdbIdentity? = null

        @Synchronized
        fun getOrCreate(context: Context): AdbIdentity {
            cached?.let { return it }

            val keyFile = File(context.filesDir, KEY_FILE)
            val certFile = File(context.filesDir, CERT_FILE)

            val loaded = tryLoad(keyFile, certFile)
            if (loaded != null) {
                Log.i(TAG, "ADB identity: loaded existing keypair")
                cached = loaded
                return loaded
            }

            Log.i(TAG, "ADB identity: no stored keypair, generating a new one")
            val created = generate()
            keyFile.writeBytes(created.privateKey.encoded)
            certFile.writeBytes(created.certificate.encoded)
            cached = created
            return created
        }

        fun exists(context: Context): Boolean =
            File(context.filesDir, KEY_FILE).exists() &&
                File(context.filesDir, CERT_FILE).exists()

        @Synchronized
        fun forget(context: Context) {
            cached = null
            listOf(KEY_FILE, CERT_FILE).forEach { name ->
                val file = File(context.filesDir, name)
                if (file.exists() && !file.delete()) {
                    Log.w(TAG, "ADB identity: could not delete $name")
                }
            }
            Log.i(TAG, "ADB identity: forgotten, pairing will be needed again")
        }

        private fun tryLoad(keyFile: File, certFile: File): AdbIdentity? {
            if (!keyFile.exists() || !certFile.exists()) return null
            return try {
                val privateKey = KeyFactory.getInstance("RSA")
                    .generatePrivate(PKCS8EncodedKeySpec(keyFile.readBytes()))
                val certificate = CertificateFactory.getInstance("X.509")
                    .generateCertificate(ByteArrayInputStream(certFile.readBytes()))
                AdbIdentity(privateKey, certificate)
            } catch (t: Throwable) {
                Log.w(TAG, "ADB identity: stored keypair unreadable, regenerating", t)
                null
            }
        }

        private fun generate(): AdbIdentity {
            val generator = KeyPairGenerator.getInstance("RSA")
            generator.initialize(KEY_SIZE, SecureRandom())
            val keyPair = generator.generateKeyPair()

            val now = System.currentTimeMillis()
            val notBefore = Date(now - 24 * 60 * 60 * 1000) // tolerate clock skew
            val notAfter = Date(now + THIRTY_YEARS_MS)
            val subject = X500Name(X500Principal(SUBJECT).name)

            val builder = JcaX509v3CertificateBuilder(
                subject,                                  // issuer: self-signed
                BigInteger(64, SecureRandom()),           // serial
                notBefore,
                notAfter,
                subject,                                  // subject
                keyPair.public,
            )

            val signer = JcaContentSignerBuilder(SIGNATURE_ALGORITHM).build(keyPair.private)
            val holder = builder.build(signer)

            val certificate = CertificateFactory.getInstance("X.509")
                .generateCertificate(ByteArrayInputStream(holder.encoded))

            return AdbIdentity(keyPair.private, certificate)
        }
    }
}
