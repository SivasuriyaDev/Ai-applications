-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**
-keep class com.mxclone.player.audio.NativeDspEngine { *; }
-keep class com.google.oboe.** { *; }
-keep class io.github.anilbeesetti.nextlib.media3ext.** { *; }
-dontwarn io.github.anilbeesetti.nextlib.media3ext.**
-keep class com.github.se_bastiaan.torrentstream.** { *; }
-dontwarn com.github.se_bastiaan.torrentstream.**
-keep class org.libtorrent4j.** { *; }
-dontwarn org.libtorrent4j.**
-keep class com.mxclone.player.movies.** { *; }
-keep class com.mxclone.player.vpn.** { *; }
-keep class io.nekohasekai.libbox.** { *; }
-dontwarn io.nekohasekai.libbox.**
-keep class go.** { *; }
-dontwarn go.**
-keepclassmembers class * {
    native <methods>;
}
