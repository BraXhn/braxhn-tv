plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// Höj vid varje version som laddas upp till Google Play (bilens AAB får 1 000 000 + detta)
val APP_VERSION_CODE = 7

android {
    namespace = "net.braxhn.tv"
    // Google Play kräver targetSdk 36 (Android 16) för nya appar och uppdateringar sedan 31 augusti 2026
    compileSdk = 36

    defaultConfig {
        applicationId = "net.braxhn.tv"
        minSdk = 29          // Android Automotive i Polestar 4 kör Android 12+ (API 31+)
        targetSdk = 36
        versionCode = APP_VERSION_CODE
        versionName = "0.8.0"
    }

    // Två varianter av samma app (samma applicationId, samma kod):
    //  - vanlig: Google TV, telefon och surfplatta, och bilen via adb. Kräver inte bil (automotive required=false).
    //  - bil: AAB:n till Google Plays eget spår för Android Automotive OS. Kräver bil (src/bil/AndroidManifest.xml).
    // Play kräver unika versionCode över alla spår, så bilen får 1 000 000 + samma nummer.
    flavorDimensions += "plats"
    productFlavors {
        create("vanlig") { dimension = "plats" }
        create("bil") {
            dimension = "plats"
            versionCode = 1_000_000 + APP_VERSION_CODE
        }
    }

    signingConfigs {
        // Egen nyckel för release (GitHub Actions sätter dessa från repo-hemligheter). Två hemligheter räcker:
        // BRAXHN_KEYSTORE_B64 (nyckelfilen) och BRAXHN_KEYSTORE_PASSWORD. Alias är annars "braxhn" och nyckelns
        // lösenord samma som filens (så skapar android-uppladdningsnyckel.yml nyckeln). Tomma värden räknas som saknade,
        // eftersom GitHub ger en tom sträng för en hemlighet som inte finns.
        create("release") {
            fun env(name: String) = System.getenv(name)?.takeIf { it.isNotBlank() }
            val ks = env("BRAXHN_KEYSTORE")
            if (ks != null) {
                if (!file(ks).exists()) throw GradleException("Nyckelfilen $ks finns inte. Kontrollera hemligheten BRAXHN_KEYSTORE_B64.")
                val pw = env("BRAXHN_KEYSTORE_PASSWORD")
                    ?: throw GradleException("Hemligheten BRAXHN_KEYSTORE_PASSWORD saknas. Lägg in lösenordet till nyckelfilen i repots inställningar.")
                storeFile = file(ks)
                storePassword = pw
                keyAlias = env("BRAXHN_KEY_ALIAS") ?: "braxhn"
                keyPassword = env("BRAXHN_KEY_PASSWORD") ?: pw
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            val rel = signingConfigs.getByName("release")
            signingConfig = if (rel.storeFile != null) rel else signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { compose = true }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    val media3 = "1.8.0"
    implementation(platform("androidx.compose:compose-bom:2025.10.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    implementation("androidx.media3:media3-exoplayer:$media3")
    implementation("androidx.media3:media3-exoplayer-hls:$media3")
    implementation("androidx.media3:media3-ui:$media3")
    implementation("androidx.media3:media3-session:$media3")
    implementation("io.coil-kt:coil-compose:2.7.0")
    // Google TV / Android TV: Fortsätt titta (Watch Next) – används bara på TV
    implementation("androidx.tvprovider:tvprovider:1.0.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-guava:1.10.2")
    // Enhetstester på JVM (app/src/test): gradle testVanligReleaseUnitTest
    testImplementation("junit:junit:4.13.2")
}
