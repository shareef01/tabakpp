package com.tabakpp.app

import android.app.Application
import com.google.firebase.FirebaseApp
import com.tabakpp.app.data.LegacyFirestoreCacheCleanup
import com.tabakpp.app.di.initKoin
import org.koin.android.ext.koin.androidContext

class TabakApp : Application() {
    override fun onCreate() {
        // Force IPv4 before any Firebase/network initialization.
        // The Android emulator's 10.0.2.2 loopback alias is IPv4-only;
        // connecting via IPv6 (source ::) fails with ENETUNREACH.
        // Must be set BEFORE FirebaseApp.initializeApp() so that gRPC/OkHttp
        // channels created by the Firebase SDK use IPv4. TestTabakApp.onCreate()
        // also sets this but is not the Application class used by AndroidJUnitRunner
        // (it falls back to TabakApp from the debug build), so the property must
        // be set here to cover the actual initialization path.
        System.setProperty("java.net.preferIPv4Stack", "true")
        super.onCreate()
        // Spark-only stack: Auth + Firestore, authorized by Firestore Security
        // Rules. App Check is deliberately NOT installed (no provider, no token,
        // no enforcement) — see SECURITY.md.
        FirebaseApp.initializeApp(this)
        // SEC-01 upgrade path: erase the pre-existing on-disk Firestore SQLite
        // cache left by installed builds that predate in-memory persistence.
        // Must run after FirebaseApp is initialized but before Koin (and thus
        // any Firestore client/settings) exists; a fresh install is a no-op.
        LegacyFirestoreCacheCleanup.cleanup(this)
        initKoin {
            androidContext(this@TabakApp)
        }
    }
}
