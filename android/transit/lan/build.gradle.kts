// The local-network side of hosting: a small web and WebSocket server for guests' phones, and
// the relay that joins them to the host's game page. Plain Kotlin with no Android classes, so
// it is tested here with real sockets. It may only use Java APIs that Android 8 has (the app's
// lint checks it).
plugins {
    id("org.jetbrains.kotlin.jvm")
}

kotlin {
    jvmToolchain(17)
}

dependencies {
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("com.google.zxing:core:3.5.3")

    testImplementation("junit:junit:4.13.2")
}

// Runs the guest server on this computer with the bundled pages, for the end-to-end test
// (android/transit/host/test/): gradle :lan:harness --args="<guest port> <bridge port> <www dir>"
tasks.register<JavaExec>("harness") {
    classpath = sourceSets["test"].runtimeClasspath
    mainClass.set("io.github.devonhope.transitlines.lan.HarnessKt")
}
