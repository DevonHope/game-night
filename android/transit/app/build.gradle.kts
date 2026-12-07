import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The release signing key lives outside git (build.sh creates it on the first build and
// points TRANSIT_KEYSTORE_PROPERTIES at it). Lose it and phones refuse every later update.
val keystoreProps = Properties().apply {
    val f = System.getenv("TRANSIT_KEYSTORE_PROPERTIES")?.let { file(it) } ?: rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "io.github.devonhope.transitlines"
    compileSdk = 35

    defaultConfig {
        applicationId = "io.github.devonhope.transitlines"
        minSdk = 26
        targetSdk = 35
        // Raise both for every release: Android only installs an update with a higher versionCode.
        versionCode = 2
        versionName = "2.0.0"
    }

    signingConfigs {
        create("release") {
            storeFile = keystoreProps.getProperty("storeFile")?.let { rootProject.file(it) }
            storePassword = keystoreProps.getProperty("storePassword")
            keyAlias = keystoreProps.getProperty("keyAlias")
            keyPassword = keystoreProps.getProperty("keyPassword")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    lint {
        abortOnError = true
        warningsAsErrors = false
        checkReleaseBuilds = true
        checkDependencies = true // also lint :lan, which must only use APIs Android 8 has
        // The games are web pages bundled in the APK; this check is about remote content.
        disable += setOf("SetJavaScriptEnabled")
    }
    androidResources {
        // Keep the game's files exactly as they are (JSON maps must not be compressed twice).
        noCompress += listOf("json")
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation(project(":lan"))

    testImplementation("junit:junit:4.13.2")
}
