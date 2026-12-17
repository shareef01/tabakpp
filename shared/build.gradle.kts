plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.androidKotlinMultiplatformLibrary)
    alias(libs.plugins.kotlinSerialization)
}

kotlin {
    android {
        namespace = "com.tabakpp.app.shared"
        compileSdk {
            version = release(libs.versions.android.compileSdk.get().toInt()) {
                minorApiLevel = libs.versions.android.compileSdkMinor.get().toInt()
            }
        }
        minSdk = libs.versions.android.minSdk.get().toInt()
        withHostTestBuilder {}
        compilerOptions {
            jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
        }
    }

    listOf(
        iosArm64(),
        iosSimulatorArm64()
    ).forEach { iosTarget ->
        iosTarget.binaries.framework {
            baseName = "Shared"
            isStatic = true
        }
    }

    sourceSets {
        commonMain.dependencies {
            implementation(libs.kotlinx.serialization.json)
            implementation(libs.kotlinx.coroutines.core)
            implementation(libs.kotlinx.datetime)
            implementation(libs.firebase.gitlive.auth)
            api(libs.firebase.gitlive.firestore)
            implementation(libs.firebase.gitlive.functions)
            // IR-03: read the raw Firestore field value so malformed `rev`
            // values (numeric strings, booleans, fractions) can be normalised
            // instead of GitLive's coercing numeric decoders accepting/erroring
            // unpredictably. Pinned to the same GitLive version as the SDK.
            implementation(libs.firebase.gitlive.common.internal)
            implementation(libs.koin.core)
            implementation(libs.androidx.lifecycle.viewmodel)
        }
        androidMain.dependencies {
            implementation(project.dependencies.platform(libs.firebase.bom))
            implementation(libs.koin.android)
            implementation(libs.androidx.credentials)
            implementation(libs.androidx.credentials.play.services.auth)
            implementation(libs.googleid)
        }
        commonTest.dependencies {
            implementation(kotlin("test"))
            implementation(libs.kotlinx.coroutines.test)
        }
        getByName("androidHostTest") {
            kotlin.srcDir("src/androidUnitTest/kotlin")
        }
    }
}

// Compatibility alias for CI scripts invoking the legacy com.android.library task name.
tasks.register("testDebugUnitTest") {
    group = "verification"
    description = "Runs Android host unit tests (alias for testAndroidHostTest)."
    dependsOn("testAndroidHostTest")
}
