plugins {
    alias(libs.plugins.android.application)
}

val appVersion =
    Regex(""""version":\s*(\d+)""")
        .find(providers.fileContents(rootProject.layout.projectDirectory.file("version.json")).asText.get())!!
        .groupValues[1]
        .toInt()

val releaseKeystore = providers.environmentVariable("ANDROID_KEYSTORE_PATH")

fun signingEnv(name: String): String =
    requireNotNull(providers.environmentVariable(name).orNull) {
        "$name must be set when ANDROID_KEYSTORE_PATH is"
    }

android {
    namespace = "com.oneloneraven.engage"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.oneloneraven.engage"
        minSdk = 33
        targetSdk = 36
        versionCode = appVersion
        versionName = appVersion.toString()
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "SERVER", "\"https://engage-app.oneloneraven.com\"")
        buildConfigField("String", "PHONES", "\"https://engage-api.oneloneraven.com\"")
    }

    signingConfigs {
        if (releaseKeystore.isPresent) {
            create("release") {
                storeFile = file(releaseKeystore.get())
                storePassword = signingEnv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = signingEnv("ANDROID_KEY_ALIAS")
                keyPassword = signingEnv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            val server = providers.gradleProperty("server").orElse("http://localhost:4180").get()
            buildConfigField("String", "SERVER", "\"$server\"")
            buildConfigField("String", "PHONES", "\"http://127.0.0.1:4173\"")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    buildFeatures {
        buildConfig = true
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        // Robolectric reaches into JDK internals: https://robolectric.org/getting-started/
        unitTests.all {
            it.jvmArgs(
                "--add-opens=java.base/java.lang=ALL-UNNAMED",
                "--add-opens=java.base/java.util=ALL-UNNAMED",
                "--add-opens=java.base/java.io=ALL-UNNAMED",
                "--add-opens=java.base/java.net=ALL-UNNAMED",
                "--add-opens=java.base/java.security=ALL-UNNAMED",
                "--add-opens=java.base/java.text=ALL-UNNAMED",
                "--add-opens=java.base/jdk.internal.access=ALL-UNNAMED",
                "--add-opens=java.desktop/java.awt.font=ALL-UNNAMED",
                "--add-opens=jdk.compiler/com.sun.tools.javac.api=ALL-UNNAMED",
            )
        }
    }

    lint {
        warningsAsErrors = true
        checkDependencies = true
        // Dependabot moves versions; a new upstream release must not fail unrelated PRs.
        disable += setOf("AndroidGradlePluginVersion", "GradleDependency", "NewerVersionAvailable", "OldTargetApi")
    }
}

kotlin {
    jvmToolchain(21)
    compilerOptions {
        allWarningsAsErrors = true
    }
}

dependencies {
    implementation(libs.androidx.webkit)
    implementation(libs.okhttp)

    testImplementation(libs.junit)
    testImplementation(libs.androidx.test.junit)
    testImplementation(libs.robolectric)

    androidTestImplementation(libs.junit)
    androidTestImplementation(libs.androidx.test.junit)
    androidTestImplementation(libs.androidx.test.runner)
}

tasks.named("check") {
    dependsOn("assembleRelease")
}
