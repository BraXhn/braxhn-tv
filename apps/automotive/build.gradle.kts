plugins {
    // compileSdk/targetSdk 36 kräver AGP 8.9.1 eller senare; AGP 8.13 kräver Gradle 8.13 eller senare (workflowen kör 8.14.3)
    id("com.android.application") version "8.13.2" apply false
    id("org.jetbrains.kotlin.android") version "2.2.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.21" apply false
    id("org.jetbrains.kotlin.plugin.serialization") version "2.2.21" apply false
}
