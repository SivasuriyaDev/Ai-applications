package com.mxclone.player.movies

import android.content.Intent
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import com.mxclone.player.data.InternalIntentGuard
import com.mxclone.player.ui.PlayerActivity

/**
 * Legacy compatibility shim: forwards any movie playback intent straight to the unified
 * normal video PlayerActivity so Movies always use the full MX Studio play panel.
 */
class MoviesPlayerActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_MOVIE_ID = "extra_movie_id"
        const val EXTRA_MOVIE_TITLE = "extra_movie_title"
        const val EXTRA_POSTER_URL = "extra_poster_url"
        const val EXTRA_BACKDROP_URL = "extra_backdrop_url"
        const val EXTRA_YEAR = "extra_year"
        const val EXTRA_DESC = "extra_desc"
        const val EXTRA_STREAM_TITLE = "extra_stream_title"
        const val EXTRA_DIRECT_URL = "extra_direct_url"
        const val EXTRA_MAGNET_URI = "extra_magnet_uri"
        const val EXTRA_FILE_IDX = "extra_file_idx"
        const val EXTRA_USER_AGENT = "extra_user_agent"
        const val EXTRA_REFERER = "extra_referer"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val movieId = intent.getStringExtra(EXTRA_MOVIE_ID).orEmpty()
        val title = intent.getStringExtra(EXTRA_MOVIE_TITLE) ?: "Movie Playback"
        val streamTitle = intent.getStringExtra(EXTRA_STREAM_TITLE) ?: title
        val directUrl = intent.getStringExtra(EXTRA_DIRECT_URL)?.takeIf { it.isNotBlank() }
        val magnetUri = intent.getStringExtra(EXTRA_MAGNET_URI)?.takeIf { it.isNotBlank() }
        val fileIdx = intent.getIntExtra(EXTRA_FILE_IDX, -1)
        val userAgent = intent.getStringExtra(EXTRA_USER_AGENT)?.takeIf { it.isNotBlank() }
        val referer = intent.getStringExtra(EXTRA_REFERER)?.takeIf { it.isNotBlank() }

        val candidate = MoviePlaybackCandidate(
            id = movieId.ifBlank { "legacy_movie" },
            displayTitle = streamTitle,
            directUrl = directUrl,
            magnetUri = magnetUri,
            fileIdx = fileIdx,
            userAgent = userAgent,
            referer = referer
        )

        if (candidate.isPlayable) {
            val forward = InternalIntentGuard.stamp(Intent(this, PlayerActivity::class.java).apply {
                putExtra(PlayerActivity.EXTRA_IS_MOVIE_MODE, true)
                putExtra(PlayerActivity.EXTRA_IS_AUDIO, false)
                putExtra(PlayerActivity.EXTRA_IS_LIVE_TV, false)
                putExtra(PlayerActivity.EXTRA_TITLE, title)
                putExtra(PlayerActivity.EXTRA_MOVIE_ID, movieId)
                putExtra(PlayerActivity.EXTRA_MOVIE_POSTER_URL, intent.getStringExtra(EXTRA_POSTER_URL))
                putExtra(PlayerActivity.EXTRA_MOVIE_BACKDROP_URL, intent.getStringExtra(EXTRA_BACKDROP_URL))
                putExtra(PlayerActivity.EXTRA_MOVIE_YEAR, intent.getStringExtra(EXTRA_YEAR))
                putExtra(PlayerActivity.EXTRA_MOVIE_DESC, intent.getStringExtra(EXTRA_DESC))
                putExtra(PlayerActivity.EXTRA_MOVIE_STREAM_TITLE, streamTitle)
                putExtra(
                    PlayerActivity.EXTRA_MOVIE_CANDIDATES_JSON,
                    MoviePlaybackCandidate.toJsonArrayString(listOf(candidate))
                )
            })
            runCatching { startActivity(forward) }
        }
        finish()
    }
}
