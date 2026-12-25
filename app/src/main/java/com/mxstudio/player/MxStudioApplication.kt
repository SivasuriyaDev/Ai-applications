package com.mxstudio.player

import android.app.Application
import com.mxstudio.player.network.ConnectivityRepository
import com.mxstudio.player.network.MoviesRepository

class MxStudioApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        ConnectivityRepository.init(this)
        MoviesRepository.ensureInitialized(this)
    }
}
