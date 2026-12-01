import java.io.File
import java.util.Base64
import java.util.Properties
import groovy.json.JsonSlurper
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("com.google.devtools.ksp")
    id("com.google.gms.google-services")
}
val ciFixture = providers.gradleProperty("parentCiFixture").orNull == "true"
/**
 * Which backend this build talks to is decided here, by the build type, and cannot be overridden from a properties
 * file. A release is what Google Play ships, so it reads parent-production.properties and the production Firebase
 * file and refuses anything else; a debug build reads parent.properties and refuses production. Neither file is in
 * this repository. environment-mapping.md holds the same pairing, and its rule that production never uses the
 * development project is enforced below rather than trusted.
 */
val devSupabaseUrl = "https://bfvybxkjxilntjgndsrm.supabase.co"
val prodSupabaseUrl = "https://dyczvldzlimhzglaxusv.supabase.co"
val wantsRelease = gradle.startParameter.taskNames.any { it.contains("release", ignoreCase = true) }
val harborEnvironment = if (ciFixture) "ci" else if (wantsRelease) "production" else "development"
val configFile = rootProject.file(
    when (harborEnvironment) {
        "ci" -> "config/ci-fixture.properties"
        "production" -> "parent-production.properties"
        else -> "parent.properties"
    }
)
require(configFile.isFile) { "Supply ${configFile.name} for the $harborEnvironment backend; no default live configuration." }
val config = Properties().apply { configFile.inputStream().use { load(it) } }
require(config.getProperty("environment") == harborEnvironment) { "Unassigned environment" }
val expectedUrl = when (harborEnvironment) {
    "ci" -> "https://parent-ci.invalid"
    "production" -> prodSupabaseUrl
    else -> devSupabaseUrl
}
require(config.getProperty("supabaseUrl") == expectedUrl) { "Wrong backend environment" }
require(harborEnvironment != "production" || config.getProperty("supabaseUrl") != devSupabaseUrl) { "Production must never use the development project" }
require(config.getProperty("publishableKey", "").matches(Regex("sb_publishable_[A-Za-z0-9_-]+"))) { "Use a publishable client key" }
require(config.getProperty("applicationId") == "dev.stmedrano.harbor.parent") { "Wrong parent package" }
val project = config.getProperty("firebaseProjectId", "")
require(project.matches(Regex("[a-z][a-z0-9-]{4,62}")) && (if (ciFixture) project == "harbor-parent-ci" else project != "harbor-parent-ci")) { "Invalid Firebase project" }
val firebaseFile = rootProject.file(
    when (harborEnvironment) {
        "ci" -> "config/ci-fixture-google-services.json"
        "production" -> "app/src/release/google-services.json"
        else -> "app/google-services.json"
    }
)
require(firebaseFile.isFile) { "Supply matching parent Firebase Android configuration at ${firebaseFile.name} for $harborEnvironment" }
val firebase = JsonSlurper().parse(firebaseFile) as Map<*, *>
require(!firebase.containsKey("private_key") && firebase["type"] != "service_account") { "Firebase client configuration required" }
require((firebase["project_info"] as? Map<*, *>)?.get("project_id") == project) { "Firebase project mismatch" }
val clients = firebase["client"] as? List<*> ?: emptyList<Any>()
require(clients.any { client ->
    val info = (client as? Map<*, *>)?.get("client_info") as? Map<*, *>
    (info?.get("android_client_info") as? Map<*, *>)?.get("package_name") == "dev.stmedrano.harbor.parent"
}) { "Firebase parent package mismatch" }
/**
 * Signing. A phone only accepts an update that is signed with the same key as the build it already has, so every
 * machine that builds Harbor has to use one key, not its own debug key. The key is never in this repository: a build
 * names it with HARBOR_KEYSTORE (a path) or, where no file can be placed, HARBOR_KEYSTORE_BASE64 (its bytes), with
 * HARBOR_KEYSTORE_PASSWORD and optionally HARBOR_KEY_ALIAS and HARBOR_KEY_PASSWORD. Either may be a Gradle property
 * instead of an environment variable. With none of them the build signs with this machine's own debug key, as before,
 * which is what CI and a plain local build do.
 */
fun harborSigning(name: String): String? = (providers.environmentVariable(name).orNull ?: providers.gradleProperty(name).orNull)
    ?.trim()?.takeIf { it.isNotEmpty() }
val harborKeystore: File? = harborSigning("HARBOR_KEYSTORE")?.let { path ->
    File(path).also { require(it.isFile) { "HARBOR_KEYSTORE names no file: $path" } }
} ?: harborSigning("HARBOR_KEYSTORE_BASE64")?.let { encoded ->
    layout.buildDirectory.file("harbor-signing.jks").get().asFile.also { file ->
        file.parentFile.mkdirs()
        file.writeBytes(Base64.getMimeDecoder().decode(encoded))
    }
}
val harborStorePassword = harborSigning("HARBOR_KEYSTORE_PASSWORD")
require(harborKeystore == null || harborStorePassword != null) { "Supply HARBOR_KEYSTORE_PASSWORD with the signing key" }

android {
    namespace = "dev.stmedrano.harbor.parent"
    compileSdk = 37
    defaultConfig {
        applicationId = "dev.stmedrano.harbor.parent"
        minSdk = 29
        targetSdk = 36
        buildConfigField("boolean", "CI_FIXTURE", ciFixture.toString())
        buildConfigField("String", "SUPABASE_URL", "\"${config.getProperty("supabaseUrl")}\"")
        buildConfigField("String", "PUBLISHABLE_KEY", "\"${config.getProperty("publishableKey")}\"")
        versionCode = 39
        versionName = "0.39-development"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    signingConfigs {
        if (harborKeystore != null) create("harbor") {
            storeFile = harborKeystore
            storePassword = harborStorePassword
            keyAlias = harborSigning("HARBOR_KEY_ALIAS") ?: "harbor"
            keyPassword = harborSigning("HARBOR_KEY_PASSWORD") ?: harborStorePassword
        }
    }
    buildTypes {
        getByName("debug") { if (harborKeystore != null) signingConfig = signingConfigs.getByName("harbor") }
        // What goes to Google Play. Shrinking stays off until a release build has been run through every screen with it on.
        getByName("release") {
            isMinifyEnabled = false
            if (harborKeystore != null) signingConfig = signingConfigs.getByName("harbor")
        }
    }
    if (ciFixture) sourceSets.getByName("main").manifest.srcFile("../config/ci-manifest.xml")
    sourceSets.getByName("androidTest").assets.srcDir("src/test/resources")
    buildFeatures { compose = true; buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
// The CI fixture is an offline test build and must never become a release, and a release variant exists at all only
// when this build was configured for production, so nothing a release task can produce carries another backend.
// "gradlew build" names neither build type, and so builds debug alone rather than a release against development.
androidComponents.beforeVariants { variant ->
    variant.enable = variant.buildType == "debug" || (!ciFixture && harborEnvironment == "production")
}
// People on Google Play see this version name.
androidComponents.onVariants(androidComponents.selector().withBuildType("release")) { variant ->
    variant.outputs.forEach { it.versionName.set("1.0.0") }
}
ksp { arg("room.schemaLocation", "$projectDir/schemas") }
dependencies {
    implementation(platform(libs.supabase.bom))
    implementation(libs.supabase.auth)
    implementation(libs.supabase.postgrest)
    implementation(libs.supabase.realtime)
    implementation(libs.supabase.functions)
    implementation(libs.ktor.okhttp)
    implementation(libs.coroutines)
    implementation(libs.serialization)
    implementation(platform(libs.compose.bom))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    debugImplementation("androidx.compose.ui:ui-tooling")
    implementation(libs.activity.compose)
    implementation(libs.room.runtime)
    implementation(libs.room.ktx)
    ksp(libs.room.compiler)
    implementation(platform(libs.firebase.bom))
    implementation("com.google.firebase:firebase-messaging")
    testImplementation("junit:junit:4.13.2")
    testImplementation(libs.coroutines.test)
    testImplementation(libs.ktor.mock)
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}

