package com.mxclone.player.movies

import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.view.inputmethod.EditorInfo
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import coil.dispose
import coil.load
import com.mxclone.player.R
import com.mxclone.player.data.InternalIntentGuard
import com.mxclone.player.databinding.MoviesActivityHomeBinding
import com.mxclone.player.ui.PlayerActivity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MoviesActivity : AppCompatActivity() {

    private lateinit var binding: MoviesActivityHomeBinding
    private lateinit var categoryAdapter: MoviesCategoryAdapter
    private lateinit var searchPosterAdapter: MoviesPosterAdapter
    private lateinit var expandedGridAdapter: MoviesPosterAdapter
    private lateinit var trailerAdapter: MoviesTrailerAdapter

    private val mainHandler = Handler(Looper.getMainLooper())
    private var pendingSearchRunnable: Runnable? = null
    private var searchJob: Job? = null
    private var homeLoadJob: Job? = null
    private var autoSyncJob: Job? = null
    private var detailMetaJob: Job? = null
    private var detailTrailerJob: Job? = null
    private var detailStreamsJob: Job? = null
    private var detailEpisodesJob: Job? = null

    private var remoteSections: List<MovieCategorySection> = emptyList()
    private var expandedSection: MovieCategorySection? = null
    private var isDetailPageOpen: Boolean = false
    private var detailSessionToken: Int = 0
    private var activeTrailerItem: MovieTrailerItem? = null
    private var activeTrailerList: List<MovieTrailerItem> = emptyList()
    private var trailerUseNoCookieMirror: Boolean = false
    private var trailerAutoTriedMirrorForYtId: String? = null
    private var trailerWebViewConfigured: Boolean = false

    private var activeCategoryFilter: String = "all" // "all" | "1tamilmv" | "hollywood" | "dubbed" | "webhd" | "predvd" | "classics" | "series"
    private var expandedSortMode: String = "latest" // "latest" | "year" | "alpha"
    private var tamilAudioOnly: Boolean = true

    // 1TamilMV 3-Category Auto-Sliding Showcase State
    private var activeSlideTab: String = "tamil" // "tamil" | "hollywood" | "dubbed"
    private var slideIndex: Int = 0
    private var currentSlideMovie: MovieCatalogItem? = null

    // Auto-update sync tracking
    private var homeLoadGeneration: Int = 0
    private var lastTmvSignature: String = ""
    private var lastSyncedAtMs: Long = 0L
    private var isLaunchingPlayer: Boolean = false

    private val slideAutoRunnable = object : Runnable {
        override fun run() {
            if (!isDetailPageOpen && expandedSection == null && binding.cardHeroBanner.visibility == View.VISIBLE) {
                val list = getSlideMoviesForTab(activeSlideTab)
                if (list.size > 1) {
                    slideIndex = (slideIndex + 1) % list.size
                    renderHeroBanner()
                }
            }
            mainHandler.postDelayed(this, SLIDE_INTERVAL_MS)
        }
    }

    private val autoSyncRunnable = object : Runnable {
        override fun run() {
            syncTamilMvUpdates(silent = false)
            mainHandler.postDelayed(this, AUTO_SYNC_INTERVAL_MS)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = MoviesActivityHomeBinding.inflate(layoutInflater)
        setContentView(binding.root)

        // Keep dark OTT status/navigation bar styling independent of host app theme
        window.statusBarColor = Color.parseColor("#0B0F1A")
        window.navigationBarColor = Color.parseColor("#07090F")
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        MoviesNetworkClient.init(this)
        val imageLoader = MoviesNetworkClient.imageLoader(this)
        categoryAdapter = MoviesCategoryAdapter(
            imageLoader = imageLoader,
            onMovieClick = { movie -> openMovieDetail(movie) },
            onCategorySeeAll = { section -> openCategoryGrid(section) }
        )
        searchPosterAdapter = MoviesPosterAdapter(
            imageLoader = imageLoader,
            isContinueWatching = false,
            gridMode = false
        ) { movie ->
            openMovieDetail(movie)
        }
        expandedGridAdapter = MoviesPosterAdapter(
            imageLoader = imageLoader,
            isContinueWatching = false,
            gridMode = true
        ) { movie ->
            openMovieDetail(movie)
        }
        trailerAdapter = MoviesTrailerAdapter(imageLoader = imageLoader) { trailer ->
            playTrailerInWebView(trailer, resetMirror = true)
        }

        binding.rvMovieCategories.layoutManager = LinearLayoutManager(this)
        binding.rvMovieCategories.adapter = categoryAdapter
        binding.rvMovieCategories.isNestedScrollingEnabled = false

        binding.rvSearchResults.layoutManager =
            LinearLayoutManager(this, LinearLayoutManager.HORIZONTAL, false)
        binding.rvSearchResults.adapter = searchPosterAdapter
        binding.rvSearchResults.isNestedScrollingEnabled = false

        binding.rvExpandedGrid.layoutManager = GridLayoutManager(this, 3)
        binding.rvExpandedGrid.adapter = expandedGridAdapter

        binding.detailPage.rvTrailers.layoutManager =
            LinearLayoutManager(this, LinearLayoutManager.HORIZONTAL, false)
        binding.detailPage.rvTrailers.adapter = trailerAdapter
        binding.detailPage.rvTrailers.isNestedScrollingEnabled = false

        binding.btnMoviesBack.setOnClickListener {
            when {
                isDetailPageOpen -> closeMovieDetail()
                expandedSection != null -> closeCategoryGrid()
                else -> finish()
            }
        }
        binding.btnMoviesRetry.setOnClickListener {
            MoviesNetworkClient.resetBypassCaches()
            loadMoviesHome(forceRefresh = true)
        }
        binding.tvMoviesSourceBadge.setOnClickListener {
            showConnectionDiagnosticDialog()
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    isDetailPageOpen -> closeMovieDetail()
                    expandedSection != null -> closeCategoryGrid()
                    else -> {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        })

        setupCategoryFilterControls()
        setupHeroSlideControls()
        setupExpandedGridControls()
        setupSearchControls()
        loadMoviesHome(forceRefresh = false)
    }

    override fun onResume() {
        super.onResume()
        isLaunchingPlayer = false
        if (isDetailPageOpen) {
            binding.detailPage.webTrailerPlayer.onResume()
        }
        if (remoteSections.isNotEmpty()) {
            renderCombinedSections()
            val missingTmv = remoteSections.none { it.id.startsWith("tmv_") }
            val vpnOn = MoviesNetworkClient.isVpnTransportActive()
            if (missingTmv && (vpnOn || System.currentTimeMillis() - lastSyncedAtMs > 12_000L)) {
                MoviesNetworkClient.resetBypassCaches()
                StremioMoviesRepository.resetTamilMvMirrorState()
                loadMoviesHome(forceRefresh = true)
            } else if (System.currentTimeMillis() - lastSyncedAtMs > 120_000L) {
                syncTamilMvUpdates(silent = true)
            }
        }
        mainHandler.removeCallbacks(slideAutoRunnable)
        mainHandler.postDelayed(slideAutoRunnable, SLIDE_INTERVAL_MS)
        mainHandler.removeCallbacks(autoSyncRunnable)
        mainHandler.postDelayed(autoSyncRunnable, AUTO_SYNC_INTERVAL_MS)
    }

    override fun onPause() {
        mainHandler.removeCallbacks(slideAutoRunnable)
        mainHandler.removeCallbacks(autoSyncRunnable)
        if (trailerWebViewConfigured) {
            binding.detailPage.webTrailerPlayer.onPause()
        }
        super.onPause()
    }

    override fun onDestroy() {
        pendingSearchRunnable?.let { mainHandler.removeCallbacks(it) }
        mainHandler.removeCallbacks(slideAutoRunnable)
        mainHandler.removeCallbacks(autoSyncRunnable)
        searchJob?.cancel()
        homeLoadJob?.cancel()
        autoSyncJob?.cancel()
        detailMetaJob?.cancel()
        detailTrailerJob?.cancel()
        detailStreamsJob?.cancel()
        detailEpisodesJob?.cancel()
        if (trailerWebViewConfigured) {
            binding.detailPage.webTrailerPlayer.apply {
                stopLoading()
                loadUrl("about:blank")
                removeJavascriptInterface("AndroidTrailerBridge")
                destroy()
            }
        }
        super.onDestroy()
    }

    private fun setupCategoryFilterControls() {
        fun styleCatChip(chip: TextView, selected: Boolean) {
            chip.setBackgroundResource(
                if (selected) R.drawable.movies_bg_play_red else R.drawable.movies_bg_ott_pill
            )
            chip.setTextColor(Color.parseColor(if (selected) "#FFFFFF" else "#CBD5E1"))
        }

        fun refreshFilterChips() {
            styleCatChip(binding.chipCatAll, activeCategoryFilter == "all")
            styleCatChip(binding.chipCatTamilMv, activeCategoryFilter == "1tamilmv")
            styleCatChip(binding.chipCatHollywood, activeCategoryFilter == "hollywood")
            styleCatChip(binding.chipCatDubbed, activeCategoryFilter == "dubbed")
            styleCatChip(binding.chipCatDubbedSeries, activeCategoryFilter == "dubbed_series")
            styleCatChip(binding.chipCatWebHd, activeCategoryFilter == "webhd")
            styleCatChip(binding.chipCatPreDvd, activeCategoryFilter == "predvd")
            styleCatChip(binding.chipCatClassics, activeCategoryFilter == "classics")
            styleCatChip(binding.chipCatSeries, activeCategoryFilter == "series")
            styleCatChip(binding.chipCatMarvelMovies, activeCategoryFilter == "marvel_movies")
            styleCatChip(binding.chipCatMarvelSeries, activeCategoryFilter == "marvel_series")
            styleCatChip(binding.chipCatAction, activeCategoryFilter == "action")
            styleCatChip(binding.chipCatDrama, activeCategoryFilter == "drama")
            styleCatChip(binding.chipCatComedy, activeCategoryFilter == "comedy")
            styleCatChip(binding.chipCatThriller, activeCategoryFilter == "thriller")
            styleCatChip(binding.chipCatSciFi, activeCategoryFilter == "scifi")
            styleCatChip(binding.chipCatHorror, activeCategoryFilter == "horror")
            styleCatChip(binding.chipCatRomance, activeCategoryFilter == "romance")

            binding.chipTamilOnlyToggle.text = if (tamilAudioOnly) "Tamil Only ✓" else "All Languages"
            binding.chipTamilOnlyToggle.setTextColor(
                Color.parseColor(if (tamilAudioOnly) "#34D399" else "#CBD5E1")
            )
        }

        val selectCategory: (String) -> Unit = { filter ->
            if (expandedSection != null) {
                closeCategoryGrid()
            }
            activeCategoryFilter = filter
            when (filter) {
                "hollywood" -> {
                    activeSlideTab = "hollywood"
                    slideIndex = 0
                }
                "dubbed" -> {
                    activeSlideTab = "dubbed"
                    slideIndex = 0
                }
                "1tamilmv" -> {
                    activeSlideTab = "tamil"
                    slideIndex = 0
                }
            }
            refreshFilterChips()
            renderHeroBanner()
            renderCombinedSections()
            if (filter in setOf("1tamilmv", "hollywood", "dubbed", "webhd", "predvd", "classics") &&
                remoteSections.isNotEmpty() &&
                remoteSections.none { it.id.startsWith("tmv_") }
            ) {
                syncTamilMvUpdates(silent = false)
            }
        }

        binding.chipCatAll.setOnClickListener { selectCategory("all") }
        binding.chipCatTamilMv.setOnClickListener { selectCategory("1tamilmv") }
        binding.chipCatHollywood.setOnClickListener { selectCategory("hollywood") }
        binding.chipCatDubbed.setOnClickListener { selectCategory("dubbed") }
        binding.chipCatDubbedSeries.setOnClickListener { selectCategory("dubbed_series") }
        binding.chipCatWebHd.setOnClickListener { selectCategory("webhd") }
        binding.chipCatPreDvd.setOnClickListener { selectCategory("predvd") }
        binding.chipCatClassics.setOnClickListener { selectCategory("classics") }
        binding.chipCatSeries.setOnClickListener { selectCategory("series") }
        binding.chipCatMarvelMovies.setOnClickListener { selectCategory("marvel_movies") }
        binding.chipCatMarvelSeries.setOnClickListener { selectCategory("marvel_series") }
        binding.chipCatAction.setOnClickListener { selectCategory("action") }
        binding.chipCatDrama.setOnClickListener { selectCategory("drama") }
        binding.chipCatComedy.setOnClickListener { selectCategory("comedy") }
        binding.chipCatThriller.setOnClickListener { selectCategory("thriller") }
        binding.chipCatSciFi.setOnClickListener { selectCategory("scifi") }
        binding.chipCatHorror.setOnClickListener { selectCategory("horror") }
        binding.chipCatRomance.setOnClickListener { selectCategory("romance") }

        binding.chipTamilOnlyToggle.setOnClickListener {
            tamilAudioOnly = !tamilAudioOnly
            refreshFilterChips()
            renderCombinedSections()
            expandedSection?.let { openCategoryGrid(it) }
            val q = binding.etMovieSearch.text?.toString()?.trim().orEmpty()
            if (q.isNotEmpty()) performSearch(q)
        }

        binding.btnMoviesRefresh.setOnClickListener {
            MoviesNetworkClient.resetBypassCaches()
            StremioMoviesRepository.resetTamilMvMirrorState()
            loadMoviesHome(forceRefresh = true)
        }

        refreshFilterChips()
    }

    private fun setupHeroSlideControls() {
        val selectSlideTab: (String) -> Unit = { tab ->
            activeSlideTab = tab
            slideIndex = 0
            renderHeroBanner()
            mainHandler.removeCallbacks(slideAutoRunnable)
            mainHandler.postDelayed(slideAutoRunnable, SLIDE_INTERVAL_MS)
        }

        binding.tabSlideTamil.setOnClickListener { selectSlideTab("tamil") }
        binding.tabSlideHollywood.setOnClickListener { selectSlideTab("hollywood") }
        binding.tabSlideDubbed.setOnClickListener { selectSlideTab("dubbed") }

        binding.btnSlidePrev.setOnClickListener {
            val list = getSlideMoviesForTab(activeSlideTab)
            if (list.isNotEmpty()) {
                slideIndex = (slideIndex - 1 + list.size) % list.size
                renderHeroBanner()
                mainHandler.removeCallbacks(slideAutoRunnable)
                mainHandler.postDelayed(slideAutoRunnable, SLIDE_INTERVAL_MS)
            }
        }

        binding.btnSlideNext.setOnClickListener {
            val list = getSlideMoviesForTab(activeSlideTab)
            if (list.isNotEmpty()) {
                slideIndex = (slideIndex + 1) % list.size
                renderHeroBanner()
                mainHandler.removeCallbacks(slideAutoRunnable)
                mainHandler.postDelayed(slideAutoRunnable, SLIDE_INTERVAL_MS)
            }
        }
    }

    private fun styleExpandedSortChips() {
        fun styleChip(chip: TextView, selected: Boolean) {
            chip.setBackgroundResource(
                if (selected) R.drawable.movies_bg_play_red else R.drawable.movies_bg_ott_pill
            )
            chip.setTextColor(Color.parseColor(if (selected) "#FFFFFF" else "#CBD5E1"))
        }
        styleChip(binding.chipSortLatest, expandedSortMode == "latest")
        styleChip(binding.chipSortYear, expandedSortMode == "year")
        styleChip(binding.chipSortAlpha, expandedSortMode == "alpha")
    }

    private fun setupExpandedGridControls() {
        binding.btnExpandedBack.setOnClickListener {
            closeCategoryGrid()
        }

        binding.chipSortLatest.setOnClickListener {
            expandedSortMode = "latest"
            styleExpandedSortChips()
            refreshExpandedGridList()
        }
        binding.chipSortYear.setOnClickListener {
            expandedSortMode = "year"
            styleExpandedSortChips()
            refreshExpandedGridList()
        }
        binding.chipSortAlpha.setOnClickListener {
            expandedSortMode = "alpha"
            styleExpandedSortChips()
            refreshExpandedGridList()
        }

        binding.etExpandedFilter.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                refreshExpandedGridList()
            }
            override fun afterTextChanged(s: Editable?) {}
        })
        styleExpandedSortChips()
    }

    private fun openCategoryGrid(section: MovieCategorySection) {
        expandedSection = section
        expandedSortMode = "latest"
        styleExpandedSortChips()
        binding.etExpandedFilter.setText("")
        binding.tvExpandedTitle.text = section.title
        refreshExpandedGridList()
        binding.scrollMoviesContent.visibility = View.GONE
        binding.layoutExpandedCategory.visibility = View.VISIBLE
    }

    private fun refreshExpandedGridList() {
        val sec = expandedSection ?: return
        val q = binding.etExpandedFilter.text?.toString()?.trim()?.lowercase(Locale.US).orEmpty()
        val baseMovies = if (tamilAudioOnly && !sec.isContinueWatching) {
            sec.movies.filter { it.hasTamilAudio }
        } else {
            sec.movies
        }
        val filtered = if (q.isEmpty()) {
            baseMovies
        } else {
            baseMovies.filter {
                it.name.lowercase(Locale.US).contains(q) ||
                    (it.releaseYear?.contains(q) == true) ||
                    (it.description?.lowercase(Locale.US)?.contains(q) == true)
            }
        }
        val sorted = when (expandedSortMode) {
            "year" -> filtered.sortedByDescending { it.releaseYear?.take(4)?.toIntOrNull() ?: 0 }
            "alpha" -> filtered.sortedBy { it.name.lowercase(Locale.US) }
            else -> filtered
        }
        binding.tvExpandedCount.text = "${sorted.size} of ${baseMovies.size} titles · Tap any poster to stream"
        expandedGridAdapter.submitList(sorted)
    }

    private fun closeCategoryGrid() {
        expandedSection = null
        binding.layoutExpandedCategory.visibility = View.GONE
        binding.scrollMoviesContent.visibility = View.VISIBLE
    }

    private fun setupSearchControls() {
        binding.etMovieSearch.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                val query = s?.toString()?.trim().orEmpty()
                binding.btnClearMovieSearch.visibility =
                    if (query.isNotEmpty()) View.VISIBLE else View.GONE

                pendingSearchRunnable?.let { mainHandler.removeCallbacks(it) }
                if (query.isEmpty()) {
                    searchJob?.cancel()
                    binding.layoutSearchResults.visibility = View.GONE
                    binding.pbSearchLoading.visibility = View.GONE
                    return
                }

                val runnable = Runnable { performSearch(query) }
                pendingSearchRunnable = runnable
                mainHandler.postDelayed(runnable, 450L)
            }

            override fun afterTextChanged(s: Editable?) {}
        })

        binding.etMovieSearch.setOnEditorActionListener { v, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH) {
                val query = v.text?.toString()?.trim().orEmpty()
                pendingSearchRunnable?.let { mainHandler.removeCallbacks(it) }
                if (query.isNotEmpty()) {
                    performSearch(query)
                }
                true
            } else {
                false
            }
        }

        binding.btnClearMovieSearch.setOnClickListener {
            binding.etMovieSearch.setText("")
        }
    }

    private fun performSearch(query: String) {
        searchJob?.cancel()
        binding.layoutSearchResults.visibility = View.VISIBLE
        binding.pbSearchLoading.visibility = View.VISIBLE
        binding.tvSearchResultHeader.text = "Searching \"$query\"..."

        searchJob = lifecycleScope.launch {
            try {
                val rawResults = StremioMoviesRepository.searchMovies(query, context = this@MoviesActivity)
                val results = if (tamilAudioOnly) {
                    rawResults.filter { it.hasTamilAudio }
                } else {
                    rawResults
                }
                binding.pbSearchLoading.visibility = View.GONE
                if (results.isEmpty()) {
                    binding.tvSearchResultHeader.text = "No Tamil audio results for \"$query\""
                    searchPosterAdapter.submitList(emptyList())
                } else {
                    binding.tvSearchResultHeader.text = "Tamil Results (${results.size})"
                    searchPosterAdapter.submitList(results)
                }
            } catch (_: Exception) {
                binding.pbSearchLoading.visibility = View.GONE
                binding.tvSearchResultHeader.text = "Search failed — check connection"
            }
        }
    }

    private fun applyHomeResultUi(homeResult: MoviesHomeResult) {
        remoteSections = homeResult.sections
        lastTmvSignature = homeResult.tamilmvSignature.orEmpty()
        lastSyncedAtMs = if (homeResult.tamilmvSyncedAt > 0L) {
            homeResult.tamilmvSyncedAt
        } else {
            System.currentTimeMillis()
        }

        updateSourceBadge(
            hasTmv = !homeResult.tamilmvActiveMirror.isNullOrBlank(),
            usedFallbackOnly = homeResult.usedFallbackOnly,
            syncedAtMs = lastSyncedAtMs
        )

        slideIndex = 0
        renderHeroBanner()
        renderCombinedSections()

        binding.shimmerMoviesHome.stopShimmer()
        binding.shimmerMoviesHome.visibility = View.GONE
        binding.layoutMoviesError.visibility = View.GONE
        binding.scrollMoviesContent.visibility = View.VISIBLE
    }

    private fun loadMoviesHome(forceRefresh: Boolean) {
        homeLoadJob?.cancel()
        val generation = ++homeLoadGeneration
        var finalApplied = false
        binding.layoutMoviesError.visibility = View.GONE
        binding.layoutExpandedCategory.visibility = View.GONE
        expandedSection = null

        val hasVisibleData = remoteSections.isNotEmpty()
        if (!hasVisibleData) {
            binding.scrollMoviesContent.visibility = View.GONE
            binding.shimmerMoviesHome.visibility = View.VISIBLE
            binding.shimmerMoviesHome.startShimmer()
        }

        val onPartial: (MoviesHomeResult) -> Unit = { partial ->
            mainHandler.post {
                if (isFinishing || isDestroyed || generation != homeLoadGeneration || finalApplied || partial.sections.isEmpty()) {
                    return@post
                }
                val currentHasTmv = remoteSections.any { it.id.startsWith("tmv_") }
                val partialHasTmv = partial.sections.any { it.id.startsWith("tmv_") }
                if (currentHasTmv && !partialHasTmv) {
                    return@post
                }
                applyHomeResultUi(partial)
            }
        }

        homeLoadJob = lifecycleScope.launch {
            try {
                if (!forceRefresh) {
                    val cached = withContext(Dispatchers.IO) {
                        MoviesDiskCache.readHomeCacheSync(this@MoviesActivity)
                    }
                    if (cached != null && cached.result.sections.isNotEmpty()) {
                        applyHomeResultUi(cached.result)
                        if (cached.isStale) {
                            if (cached.result.sections.any { it.id.startsWith("tmv_") }) {
                                finalApplied = true
                                syncTamilMvUpdates(silent = true)
                            } else {
                                val fresh = StremioMoviesRepository.loadHomeCatalogs(
                                    context = this@MoviesActivity,
                                    forceRefresh = true,
                                    onPartialResult = onPartial
                                )
                                finalApplied = true
                                applyHomeResultUi(fresh)
                            }
                        } else {
                            finalApplied = true
                        }
                        return@launch
                    }
                }

                val homeResult = StremioMoviesRepository.loadHomeCatalogs(
                    context = this@MoviesActivity,
                    forceRefresh = forceRefresh,
                    onPartialResult = onPartial
                )
                finalApplied = true
                applyHomeResultUi(homeResult)
            } catch (e: Exception) {
                finalApplied = true
                if (remoteSections.isNotEmpty()) {
                    binding.shimmerMoviesHome.stopShimmer()
                    binding.shimmerMoviesHome.visibility = View.GONE
                    binding.scrollMoviesContent.visibility = View.VISIBLE
                } else {
                    binding.shimmerMoviesHome.stopShimmer()
                    binding.shimmerMoviesHome.visibility = View.GONE
                    binding.scrollMoviesContent.visibility = View.GONE
                    binding.layoutMoviesError.visibility = View.VISIBLE
                    binding.tvMoviesErrorMsg.text = e.message?.takeIf { it.isNotBlank() }
                        ?: "Unable to load movie catalogs. Check your internet connection."
                }
            }
        }
    }

    private fun syncTamilMvUpdates(silent: Boolean) {
        if (remoteSections.isEmpty()) return
        if (autoSyncJob?.isActive == true) return

        autoSyncJob = lifecycleScope.launch {
            try {
                val bundle = StremioMoviesRepository.fetchLiveTamilMvBundle(forceRefresh = true)
                if (bundle.sections.isEmpty()) {
                    if (!silent) {
                        Toast.makeText(
                            this@MoviesActivity,
                            "1TamilMV mirror unreachable — try switching Wi-Fi / Mobile Data",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                    return@launch
                }

                lastSyncedAtMs = bundle.syncedAt
                val hadTmvBefore = remoteSections.any { it.id.startsWith("tmv_") }
                if (!hadTmvBefore || (bundle.signature.isNotBlank() && bundle.signature != lastTmvSignature)) {
                    val (mergedSections, newCount) = MoviesDiskCache.mergeTamilMvSectionsIncremental(
                        previousSections = remoteSections,
                        freshTmvSections = bundle.sections
                    )

                    lastTmvSignature = bundle.signature
                    remoteSections = mergedSections

                    withContext(Dispatchers.IO) {
                        MoviesDiskCache.writeHomeCache(
                            this@MoviesActivity,
                            MoviesHomeResult(
                                sections = mergedSections,
                                activeSourceSummary = "1TamilMV + MediaFusion + Marvel + Genres",
                                usedFallbackOnly = false,
                                tamilmvActiveMirror = bundle.mirrorUsed,
                                tamilmvSignature = bundle.signature,
                                tamilmvSyncedAt = bundle.syncedAt
                            )
                        )
                    }

                    renderHeroBanner()
                    renderCombinedSections()

                    val openSec = expandedSection
                    if (openSec != null && openSec.id.startsWith("tmv_")) {
                        mergedSections.firstOrNull { it.id == openSec.id }?.let { updated ->
                            expandedSection = updated
                            binding.tvExpandedTitle.text = updated.title
                            refreshExpandedGridList()
                        }
                    }

                    updateSourceBadge(
                        hasTmv = !bundle.mirrorUsed.isNullOrBlank(),
                        usedFallbackOnly = false,
                        syncedAtMs = bundle.syncedAt
                    )

                    if (!silent && newCount > 0) {
                        Toast.makeText(
                            this@MoviesActivity,
                            "1TamilMV Updated: +$newCount new movie${if (newCount > 1) "s" else ""}",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                } else {
                    updateSourceBadge(
                        hasTmv = !bundle.mirrorUsed.isNullOrBlank(),
                        usedFallbackOnly = false,
                        syncedAtMs = bundle.syncedAt
                    )
                }
            } catch (_: Exception) {
                // Silent background auto-update failure should never interrupt playback/browsing
            }
        }
    }

    private fun updateSourceBadge(hasTmv: Boolean, usedFallbackOnly: Boolean, syncedAtMs: Long) {
        val timeLabel = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(syncedAtMs))
        val uniqueCount = remoteSections.flatMap { it.movies }.map { it.id }.distinct().size
        binding.tvMoviesSourceBadge.text = when {
            hasTmv && uniqueCount > 0 -> "1TamilMV · $uniqueCount · $timeLabel"
            hasTmv -> "1TamilMV · $timeLabel"
            usedFallbackOnly -> "Fallback · Tap to Fix"
            else -> "No 1TamilMV · Tap to Fix"
        }
    }

    private fun openCloudflareWarpOrDnsSettings() {
        val warpPkg = "com.cloudflare.onedotonedotonedotone"
        val launchIntent = packageManager.getLaunchIntentForPackage(warpPkg)
        if (launchIntent != null) {
            runCatching { startActivity(launchIntent) }
            return
        }
        val openedSettings = runCatching {
            startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS))
            true
        }.getOrDefault(false)
        if (!openedSettings) {
            runCatching {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$warpPkg")))
            }
        } else {
            Toast.makeText(
                this,
                "Set Private DNS to 1dot1dot1dot1.cloudflare-dns.com or install 1.1.1.1 WARP",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    private fun showConnectionDiagnosticDialog() {
        val hasTmv = remoteSections.any { it.id.startsWith("tmv_") }
        val vpnOn = MoviesNetworkClient.isVpnTransportActive()
        val diag = StremioMoviesRepository.getLastTmvDiagnostic()
            ?: MoviesNetworkClient.getLastHostError("www.1tamilmv.de")
        val msg = buildString {
            append(if (hasTmv) "1TamilMV is connected." else "1TamilMV could not load on this network.")
            append("\nVPN (1.1.1.1 / WARP): ")
            append(if (vpnOn) "Active" else "Not detected")
            if (!diag.isNullOrBlank()) {
                append("\nDetails: ")
                append(diag)
            }
            if (!hasTmv && !vpnOn) {
                append("\n\nTip: Tap Retry first. If your mobile ISP hard-blocks 1TamilMV TLS/DNS, turn on Cloudflare 1.1.1.1 WARP VPN and return to this screen.")
            }
        }
        AlertDialog.Builder(this)
            .setTitle("1TamilMV Connection Status")
            .setMessage(msg)
            .setPositiveButton("Retry 1TamilMV") { _, _ ->
                MoviesNetworkClient.resetBypassCaches()
                StremioMoviesRepository.resetTamilMvMirrorState()
                loadMoviesHome(forceRefresh = true)
            }
            .setNeutralButton("Open 1.1.1.1 / DNS") { _, _ ->
                openCloudflareWarpOrDnsSettings()
            }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun getFilteredRemoteSections(): List<MovieCategorySection> {
        return remoteSections
            .filter { sec ->
                when (activeCategoryFilter) {
                    "1tamilmv" -> sec.id.startsWith("tmv_")
                    "hollywood" -> sec.id == "tmv_hollywood"
                    "dubbed" -> sec.id == "tmv_dubbed" || sec.id == "tamil_dubbed"
                    "dubbed_series" -> sec.id == "isaidub_dubbed_series" ||
                        sec.id == "tmv_dubbed_series" ||
                        sec.id == "mf_dubbed_series"
                    "webhd" -> sec.id == "tmv_webhd" || sec.id == "tamil_hdrip"
                    "predvd" -> sec.id == "tmv_predvd" || sec.id == "tamil_tcrip"
                    "classics" -> sec.id == "tmv_classics" || sec.id == "tamil_old"
                    "series" -> sec.id == "moviesda_tamil_series" ||
                        sec.id == "isaidub_dubbed_series" ||
                        sec.id == "tmv_series" ||
                        sec.id == "tmv_dubbed_series" ||
                        sec.id == "mf_tamil_series" ||
                        sec.id == "mf_dubbed_series" ||
                        sec.id == "marvel_series"
                    "marvel_movies" -> sec.id == "marvel_movies"
                    "marvel_series" -> sec.id == "marvel_series"
                    "action" -> sec.id == "genre_action"
                    "drama" -> sec.id == "genre_drama"
                    "comedy" -> sec.id == "genre_comedy"
                    "thriller" -> sec.id == "genre_thriller"
                    "scifi" -> sec.id == "genre_scifi"
                    "horror" -> sec.id == "genre_horror"
                    "romance" -> sec.id == "genre_romance"
                    else -> true
                }
            }
            .map { sec ->
                val filteredMovies = if (tamilAudioOnly) {
                    sec.movies.filter { it.hasTamilAudio }
                } else {
                    sec.movies
                }
                sec.copy(movies = filteredMovies)
            }
            .filter { it.movies.isNotEmpty() }
    }

    private fun renderCombinedSections() {
        val combined = ArrayList<MovieCategorySection>(remoteSections.size + 1)
        if (activeCategoryFilter == "all") {
            val continueItems = MoviesPreferences.getContinueWatchingItems(this)
            if (continueItems.isNotEmpty()) {
                combined.add(
                    MovieCategorySection(
                        id = "continue_watching",
                        title = "Continue Watching",
                        subtitle = "${continueItems.size} saved",
                        sourceTag = "Local",
                        movies = continueItems,
                        isContinueWatching = true
                    )
                )
            }
        }
        combined.addAll(getFilteredRemoteSections())
        categoryAdapter.submitSections(combined)
    }

    private fun getSlideMoviesForTab(tab: String): List<MovieCatalogItem> {
        val targetSectionId = when (tab) {
            "hollywood" -> "tmv_hollywood"
            "dubbed" -> "tmv_dubbed"
            else -> "tmv_tamil"
        }
        val sec = remoteSections.firstOrNull { it.id == targetSectionId }
            ?: remoteSections.firstOrNull { it.id.startsWith("tmv_") }
            ?: remoteSections.firstOrNull()
        val list = sec?.movies.orEmpty()
        val withArt = list.filter { !it.posterUrl.isNullOrBlank() || !it.backgroundUrl.isNullOrBlank() }
        return (withArt.ifEmpty { list }).take(10)
    }

    private fun styleSlideTab(view: TextView, selected: Boolean) {
        view.setBackgroundResource(
            if (selected) R.drawable.movies_bg_play_red else R.drawable.movies_bg_ott_pill
        )
        view.setTextColor(Color.parseColor(if (selected) "#FFFFFF" else "#CBD5E1"))
    }

    private fun renderHeroBanner() {
        styleSlideTab(binding.tabSlideTamil, activeSlideTab == "tamil")
        styleSlideTab(binding.tabSlideHollywood, activeSlideTab == "hollywood")
        styleSlideTab(binding.tabSlideDubbed, activeSlideTab == "dubbed")

        val slides = getSlideMoviesForTab(activeSlideTab)
        if (slides.isEmpty() || activeCategoryFilter in setOf(
                "dubbed_series", "webhd", "predvd", "classics", "series",
                "marvel_movies", "marvel_series", "action", "drama", "comedy",
                "thriller", "scifi", "horror", "romance"
            )
        ) {
            binding.cardHeroBanner.visibility = View.GONE
            currentSlideMovie = null
            return
        }

        if (slideIndex >= slides.size) slideIndex = 0
        val candidate = slides[slideIndex]
        currentSlideMovie = candidate

        binding.cardHeroBanner.visibility = View.VISIBLE
        binding.tvSlideCounter.text = "${slideIndex + 1}/${slides.size}"
        binding.tvHeroTitle.text = candidate.name

        val tabLabel = when (activeSlideTab) {
            "hollywood" -> "1TAMILMV · HOLLYWOOD"
            "dubbed" -> "1TAMILMV · DUBBED"
            else -> "1TAMILMV · TAMIL"
        }
        binding.tvHeroBadge.text = tabLabel
        binding.tvHeroAudioBadge.text = candidate.audioBadge?.takeIf { it.isNotBlank() } ?: "TAMIL AUDIO"

        val qBadge = candidate.qualityBadge?.takeIf { it.isNotBlank() }
        if (qBadge != null) {
            binding.tvHeroQualityBadge.visibility = View.VISIBLE
            binding.tvHeroQualityBadge.text = qBadge
        } else {
            binding.tvHeroQualityBadge.visibility = View.GONE
        }

        val metaParts = ArrayList<String>(3)
        candidate.releaseYear?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
        candidate.imdbRating?.takeIf { it.isNotBlank() && it != "0" }?.let { metaParts.add("IMDb ★ $it") }
        candidate.description?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
        binding.tvHeroMeta.text = metaParts.joinToString("  ·  ").ifBlank {
            "1TamilMV Auto-Updated Feed · Tamil Audio & Multi-Track Ready"
        }

        val heroImg = candidate.backgroundUrl ?: candidate.posterUrl
        binding.ivHeroBackdrop.dispose()
        if (!heroImg.isNullOrBlank()) {
            binding.ivHeroBackdrop.load(heroImg, MoviesNetworkClient.imageLoader(this)) {
                crossfade(true)
                error(R.drawable.movies_bg_poster_placeholder)
            }
        } else {
            binding.ivHeroBackdrop.setImageResource(R.drawable.movies_bg_poster_placeholder)
        }

        binding.btnHeroInfo.setOnClickListener {
            openMovieDetail(candidate)
        }
        binding.btnHeroPlay.setOnClickListener {
            quickPlayHeroMovie(candidate)
        }
        binding.cardHeroBanner.setOnClickListener {
            openMovieDetail(candidate)
        }
    }

    private fun quickPlayHeroMovie(movie: MovieCatalogItem) {
        val seriesMode = isSeriesItem(movie)
        val priorityCat = classifyMoviePriorityCategory(movie, seriesMode)
        Toast.makeText(
            this,
            when (priorityCat) {
                TorrentTrackersConfig.ContentPriorityCategory.DUBBED_SERIES ->
                    "Finding 1080p NetMirror / isaiDub / 1TamilMV for ${movie.name}..."
                TorrentTrackersConfig.ContentPriorityCategory.TAMIL_SERIES ->
                    "Finding 1080p NetMirror / Moviesda / 1TamilMV for ${movie.name}..."
                TorrentTrackersConfig.ContentPriorityCategory.MOVIE ->
                    "Finding 1080p NetMirror / 1TamilMV stream for ${movie.name}..."
            },
            Toast.LENGTH_SHORT
        ).show()
        lifecycleScope.launch {
            if (seriesMode) {
                val epRes = try {
                    StremioMoviesRepository.fetchSeriesEpisodes(
                        seriesId = movie.id,
                        topicUrl = movie.topicUrl,
                        requestedQuality = "1080p",
                        context = this@MoviesActivity,
                        forceRefresh = false,
                        titleHint = movie.name,
                        yearHint = movie.releaseYear,
                        catalogSourceHint = movie.catalogSource,
                        imdbIdHint = movie.imdbId
                    )
                } catch (_: Exception) {
                    null
                }
                if (isFinishing || isDestroyed) return@launch
                val firstEp = epRes?.episodes?.firstOrNull()
                if (firstEp != null && TorrentTrackersConfig.is1080pQuality(firstEp.qualityLabel)) {
                    if (!firstEp.resolveOnPlay) {
                        val epMovie = movie.copy(
                            id = "${movie.id}_s${firstEp.season}e${firstEp.episode}",
                            name = "${movie.name} · S${firstEp.season}E${firstEp.episode.toString().padStart(2, '0')}"
                        )
                        launchMoviePlayer(epMovie, firstEp.toStreamOption(), emptyList(), lock1080p = true)
                        return@launch
                    } else {
                        val resolvedEpStreams = try {
                            StremioMoviesRepository.fetchStreamsForMovie(
                                context = this@MoviesActivity,
                                movieId = movie.id,
                                topicUrl = movie.topicUrl,
                                imdbIdHint = movie.imdbId,
                                tamilOnly = true,
                                season = firstEp.season,
                                episode = firstEp.episode,
                                movieTitleHint = movie.name,
                                releaseYearHint = movie.releaseYear,
                                catalogSourceHint = movie.catalogSource
                            ).first
                        } catch (_: Exception) {
                            emptyList<MovieStreamOption>()
                        }
                        if (isFinishing || isDestroyed) return@launch
                        val bestEp1080 = TorrentTrackersConfig.selectSmartDefaultStream(
                            streams = resolvedEpStreams,
                            preferTamil = true,
                            category = priorityCat,
                            lock1080p = true
                        )
                        if (bestEp1080 != null) {
                            val epMovie = movie.copy(
                                id = "${movie.id}_s${firstEp.season}e${firstEp.episode}",
                                name = "${movie.name} · S${firstEp.season}E${firstEp.episode.toString().padStart(2, '0')}"
                            )
                            launchMoviePlayer(epMovie, bestEp1080, resolvedEpStreams, lock1080p = true)
                            return@launch
                        }
                    }
                }
            }
            val (streams, _) = try {
                StremioMoviesRepository.fetchStreamsForMovie(
                    context = this@MoviesActivity,
                    movieId = movie.id,
                    topicUrl = movie.topicUrl,
                    imdbIdHint = movie.imdbId,
                    tamilOnly = true,
                    movieTitleHint = movie.name,
                    releaseYearHint = movie.releaseYear,
                    catalogSourceHint = movie.catalogSource
                )
            } catch (_: Exception) {
                emptyList<MovieStreamOption>() to 0
            }
            if (isFinishing || isDestroyed) return@launch
            val best = TorrentTrackersConfig.selectSmartDefaultStream(
                streams = streams,
                preferTamil = true,
                category = priorityCat,
                lock1080p = true
            )
            if (best != null) {
                launchMoviePlayer(movie, best, streams, lock1080p = true)
            } else {
                Toast.makeText(
                    this@MoviesActivity,
                    "1080p video is not available for ${movie.name}. Play Video is locked to 1080p only.",
                    Toast.LENGTH_LONG
                ).show()
                if (!isDetailPageOpen) {
                    openMovieDetail(movie)
                }
            }
        }
    }

    private fun isSeriesItem(movie: MovieCatalogItem): Boolean {
        if (movie.isSeries) return true
        if (movie.id.startsWith("mda:") || movie.id.startsWith("idb:")) return true
        val src = movie.catalogSource.lowercase(Locale.US)
        val desc = movie.description.orEmpty().lowercase(Locale.US)
        val name = movie.name.lowercase(Locale.US)
        return src.contains("series") ||
            Regex("""\b(s\d{1,2}\s*ep|season\s*\d+|web\s*series|ep\s*\(\d+)\b""").containsMatchIn("$name $desc")
    }

    private fun classifyMoviePriorityCategory(
        movie: MovieCatalogItem,
        isSeries: Boolean = isSeriesItem(movie)
    ): TorrentTrackersConfig.ContentPriorityCategory {
        if (!isSeries) return TorrentTrackersConfig.ContentPriorityCategory.MOVIE
        if (movie.id.startsWith("mda:") || MoviesdaDirectResolver.isMoviesdaRelatedUrl(movie.topicUrl)) {
            return TorrentTrackersConfig.ContentPriorityCategory.TAMIL_SERIES
        }
        if (movie.id.startsWith("idb:") || IsaiDubDirectResolver.isIsaiDubRelatedUrl(movie.topicUrl)) {
            return TorrentTrackersConfig.ContentPriorityCategory.DUBBED_SERIES
        }
        val hint = "${movie.catalogSource} ${movie.name}"
        if (Regex(
                """\b(hollywood|marvel|english|korean|hindi|telugu|malayalam|japanese|chinese|spanish|dubbed|isaidub)\b""",
                RegexOption.IGNORE_CASE
            ).containsMatchIn(hint)
        ) {
            return TorrentTrackersConfig.ContentPriorityCategory.DUBBED_SERIES
        }
        return TorrentTrackersConfig.ContentPriorityCategory.TAMIL_SERIES
    }

    private inner class TrailerJsBridge(private val expectedSession: Int) {
        @JavascriptInterface
        fun onPlayerReady() {
            mainHandler.post {
                if (!isDetailPageOpen || detailSessionToken != expectedSession || isFinishing || isDestroyed) return@post
                binding.detailPage.layoutTrailerLoading.visibility = View.GONE
            }
        }

        @JavascriptInterface
        fun onPlayerError(code: Int) {
            mainHandler.post {
                if (!isDetailPageOpen || detailSessionToken != expectedSession || isFinishing || isDestroyed) return@post
                handleTrailerEmbedError(code)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureTrailerWebViewConfigured() {
        if (trailerWebViewConfigured) return
        trailerWebViewConfigured = true
        val webView = binding.detailPage.webTrailerPlayer
        webView.setBackgroundColor(Color.parseColor("#020307"))
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            loadWithOverviewMode = true
            useWideViewPort = true
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            setSupportMultipleWindows(false)
        }
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return true
                val scheme = uri.scheme?.lowercase(Locale.US).orEmpty()
                val host = uri.host?.lowercase(Locale.US).orEmpty()
                val path = uri.path.orEmpty()
                if (scheme == "about" && uri.schemeSpecificPart == "blank") {
                    return false
                }
                if (scheme == "https" &&
                    (host == "www.youtube.com" || host == "www.youtube-nocookie.com") &&
                    path.startsWith("/embed/")
                ) {
                    return false
                }
                if (scheme == "http" || scheme == "https") {
                    openExternalYoutubeUrl(uri.toString())
                    return true
                }
                return true
            }
        }
    }

    private fun openExternalYoutubeUrl(url: String) {
        val parsed = runCatching { Uri.parse(url) }.getOrNull() ?: return
        val scheme = parsed.scheme?.lowercase(Locale.US)
        val host = parsed.host?.lowercase(Locale.US).orEmpty()
        if ((scheme != "https" && scheme != "http") || host.isBlank() || !parsed.userInfo.isNullOrEmpty()) {
            return
        }
        try {
            startActivity(Intent(Intent.ACTION_VIEW, parsed))
        } catch (_: Exception) {
            Toast.makeText(this, "No app found to open YouTube link.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun stopTrailerPlayback() {
        activeTrailerItem = null
        if (trailerWebViewConfigured) {
            binding.detailPage.webTrailerPlayer.apply {
                stopLoading()
                loadUrl("about:blank")
                onPause()
                visibility = View.GONE
            }
        } else {
            binding.detailPage.webTrailerPlayer.visibility = View.GONE
        }
    }

    private fun handleTrailerEmbedError(errorCode: Int) {
        val current = activeTrailerItem ?: return
        // Auto-retry once on youtube-nocookie mirror before showing the YouTube external fallback card
        if (!trailerUseNoCookieMirror && trailerAutoTriedMirrorForYtId != current.ytId) {
            trailerAutoTriedMirrorForYtId = current.ytId
            trailerUseNoCookieMirror = true
            playTrailerInWebView(current, resetMirror = false)
            return
        }
        binding.detailPage.layoutTrailerLoading.visibility = View.GONE
        binding.detailPage.webTrailerPlayer.visibility = View.GONE
        binding.detailPage.layoutTrailerFallback.visibility = View.VISIBLE
        binding.detailPage.tvTrailerFallbackTitle.text = if (errorCode == 101 || errorCode == 150) {
            "Studio restricted in-app playback for this trailer"
        } else {
            "Trailer preview unavailable in embedded player"
        }
        binding.detailPage.tvTrailerFallbackSub.text =
            "Watch it directly in the YouTube app or start streaming the movie right below."
        binding.detailPage.btnTrailerFallbackMirror.visibility = View.VISIBLE
    }

    private fun playTrailerInWebView(trailer: MovieTrailerItem, resetMirror: Boolean) {
        if (!isDetailPageOpen || isFinishing || isDestroyed) return
        val safeYtId = trailer.ytId.trim()
        if (!Regex("^[A-Za-z0-9_-]{11}$").matches(safeYtId)) return

        if (resetMirror) {
            trailerUseNoCookieMirror = false
            trailerAutoTriedMirrorForYtId = null
        }

        activeTrailerItem = trailer
        trailerAdapter.setSelectedYtId(safeYtId)

        val detail = binding.detailPage
        detail.layoutTrailerFallback.visibility = View.GONE
        detail.layoutTrailerLoading.visibility = View.VISIBLE
        detail.tvTrailerLoadingMsg.text = "Loading ${trailer.type.lowercase(Locale.US)}..."

        detail.layoutTrailerInfoBar.visibility = View.VISIBLE
        detail.tvTrailerActiveType.text = trailer.type.uppercase(Locale.US)
        detail.tvTrailerActiveTamil.visibility = if (trailer.isTamilTagged) View.VISIBLE else View.GONE
        detail.tvTrailerActiveTitle.text = trailer.title
        detail.btnTrailerMirrorToggle.text =
            if (trailerUseNoCookieMirror) "Mirror: No-Cookie ✓" else "Mirror: Standard"

        ensureTrailerWebViewConfigured()
        val host = if (trailerUseNoCookieMirror) "www.youtube-nocookie.com" else "www.youtube.com"
        val baseUrl = "https://$host"
        val embedSrc =
            "https://$host/embed/$safeYtId?autoplay=1&rel=0&modestbranding=1&playsinline=1&enablejsapi=1&origin=https://$host"

        detail.webTrailerPlayer.removeJavascriptInterface("AndroidTrailerBridge")
        detail.webTrailerPlayer.addJavascriptInterface(
            TrailerJsBridge(detailSessionToken),
            "AndroidTrailerBridge"
        )
        detail.webTrailerPlayer.onResume()
        detail.webTrailerPlayer.visibility = View.VISIBLE

        val html = """
            <!DOCTYPE html>
            <html>
            <head>
              <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"/>
              <style>
                html, body { margin:0; padding:0; width:100%; height:100%; background:#020307; overflow:hidden; }
                iframe { border:0; width:100%; height:100%; display:block; }
              </style>
            </head>
            <body>
              <iframe id="ytplayer"
                src="$embedSrc"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                allowfullscreen
                referrerpolicy="strict-origin-when-cross-origin">
              </iframe>
              <script src="https://www.youtube.com/iframe_api"></script>
              <script>
                var player;
                function onYouTubeIframeAPIReady() {
                  try {
                    player = new YT.Player('ytplayer', {
                      events: {
                        onReady: function() {
                          try { AndroidTrailerBridge.onPlayerReady(); } catch(e) {}
                        },
                        onError: function(ev) {
                          try { AndroidTrailerBridge.onPlayerError(ev && ev.data ? ev.data : 150); } catch(e) {}
                        }
                      }
                    });
                  } catch(e) {
                    try { AndroidTrailerBridge.onPlayerReady(); } catch(_) {}
                  }
                }
                setTimeout(function() {
                  try { AndroidTrailerBridge.onPlayerReady(); } catch(e) {}
                }, 3200);
              </script>
            </body>
            </html>
        """.trimIndent()

        detail.webTrailerPlayer.loadDataWithBaseURL(
            baseUrl,
            html,
            "text/html",
            "utf-8",
            null
        )
    }

    private fun closeMovieDetail() {
        detailSessionToken++
        isDetailPageOpen = false
        detailMetaJob?.cancel()
        detailTrailerJob?.cancel()
        detailStreamsJob?.cancel()
        detailEpisodesJob?.cancel()
        stopTrailerPlayback()
        binding.detailPage.root.visibility = View.GONE
        binding.layoutHomeHeader.visibility = View.VISIBLE
        if (expandedSection != null) {
            binding.layoutExpandedCategory.visibility = View.VISIBLE
        } else {
            binding.scrollMoviesContent.visibility = View.VISIBLE
        }
    }

    private fun openMovieDetail(initialMovie: MovieCatalogItem) {
        if (isFinishing || isDestroyed) return

        detailMetaJob?.cancel()
        detailTrailerJob?.cancel()
        detailStreamsJob?.cancel()
        detailEpisodesJob?.cancel()
        stopTrailerPlayback()

        val session = ++detailSessionToken
        isDetailPageOpen = true

        val detail = binding.detailPage
        binding.layoutHomeHeader.visibility = View.GONE
        binding.scrollMoviesContent.visibility = View.GONE
        binding.layoutExpandedCategory.visibility = View.GONE
        detail.root.visibility = View.VISIBLE
        detail.scrollMovieDetail.scrollTo(0, 0)

        val imageLoader = MoviesNetworkClient.imageLoader(this)
        val isSeries = isSeriesItem(initialMovie) && (
            initialMovie.id.startsWith("mda:") ||
                initialMovie.id.startsWith("idb:") ||
                initialMovie.id.startsWith("tmv:") ||
                initialMovie.id.startsWith("nm:") ||
                initialMovie.id.startsWith("tt")
            )
        var currentMovie = initialMovie
        var allStreams: List<MovieStreamOption> = emptyList()
        var streamsFetchFinished = false
        var totalBeforeFilter = 0
        var activeFilter = "all" // "all" | "fast" | "pure_tamil" | "multi_audio" | "1080p" | "4k"
        var includeOtherAudio = false

        var showRawSourcesMode = !isSeries
        var seriesResult: SeriesEpisodesResult? = null
        var episodesFetchFinished = !isSeries
        var requestedSeriesQuality = "1080p"
        var selectedSeriesSeason: Int? = null
        var selectedEpRangeIdx = 0
        fun currentPriorityCategory(): TorrentTrackersConfig.ContentPriorityCategory =
            classifyMoviePriorityCategory(currentMovie, isSeries)
        activeTrailerList = emptyList()
        activeTrailerItem = null
        trailerUseNoCookieMirror = false
        trailerAutoTriedMirrorForYtId = null

        fun bindMovieHeader(movie: MovieCatalogItem) {
            detail.tvDetailTopTitle.text = movie.name
            detail.tvDetailTitle.text = movie.name
            val metaParts = ArrayList<String>(5)
            if (isSeries) metaParts.add("Web Series")
            movie.audioBadge?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
            movie.qualityBadge?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
            movie.releaseYear?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
            movie.runtime?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
            movie.imdbRating?.takeIf { it.isNotBlank() && it != "0" }?.let { metaParts.add("IMDb ★ $it") }
            if (movie.genres.isNotEmpty()) {
                metaParts.add(movie.genres.take(3).joinToString(", "))
            }
            val resumeMs = MoviesPreferences.getResumePositionMs(this, movie.id)
            if (resumeMs >= 3_000L) {
                val mins = resumeMs / 60_000L
                metaParts.add("Resume at ${mins}m")
            }
            detail.tvDetailMeta.text = metaParts.joinToString(" · ").ifBlank { movie.catalogSource }
            detail.tvDetailOverview.text = movie.description?.takeIf { it.isNotBlank() }
                ?: if (isSeries) {
                    "Episode-wise 1080p Tamil Web Series playback ready (auto-fallback if 1080p unavailable)."
                } else {
                    "Multi-audio & 1TamilMV streaming ready. Switch Tamil / English / Telugu / Hindi audio tracks inside the player."
                }

            val poster = movie.posterUrl ?: movie.backgroundUrl
            if (!poster.isNullOrBlank()) {
                detail.ivDetailPoster.load(poster, imageLoader) {
                    crossfade(true)
                    error(R.drawable.movies_bg_poster_placeholder)
                }
            }
            val backdrop = movie.backgroundUrl ?: movie.posterUrl
            if (!backdrop.isNullOrBlank()) {
                detail.ivTrailerBackdrop.load(backdrop, imageLoader) {
                    crossfade(true)
                    error(R.drawable.movies_bg_poster_placeholder)
                }
            } else {
                detail.ivTrailerBackdrop.setImageResource(R.drawable.movies_bg_poster_placeholder)
            }
        }

        val streamAdapter = MoviesStreamAdapter(
            onStreamDownloadClick = { chosenStream ->
                startDirectMovieDownload(currentMovie, chosenStream)
            },
            onStreamClick = { chosenStream ->
                stopTrailerPlayback()
                launchMoviePlayer(currentMovie, chosenStream, allStreams)
            }
        )
        fun playSeriesEpisode(ep: SeriesEpisodeOption, lock1080p: Boolean = false) {
            if (lock1080p && !TorrentTrackersConfig.is1080pQuality(ep.qualityLabel)) {
                Toast.makeText(
                    this,
                    "1080p is not available for Episode ${ep.episode}. Play Video is locked to 1080p only.",
                    Toast.LENGTH_LONG
                ).show()
                return
            }
            val epMovie = currentMovie.copy(
                id = "${currentMovie.id}_s${ep.season}e${ep.episode}",
                name = "${currentMovie.name} · S${ep.season}E${ep.episode.toString().padStart(2, '0')}"
            )
            if (!ep.resolveOnPlay) {
                stopTrailerPlayback()
                launchMoviePlayer(epMovie, ep.toStreamOption(), allStreams, lock1080p = lock1080p)
                return
            }
            Toast.makeText(
                this,
                "Finding NetMirror ${if (lock1080p) "1080p" else ep.qualityLabel} source for ${epMovie.name}...",
                Toast.LENGTH_SHORT
            ).show()
            lifecycleScope.launch {
                val (tamilStreams, _) = try {
                    StremioMoviesRepository.fetchStreamsForMovie(
                        context = this@MoviesActivity,
                        movieId = currentMovie.id,
                        topicUrl = currentMovie.topicUrl,
                        imdbIdHint = currentMovie.imdbId,
                        tamilOnly = true,
                        season = ep.season,
                        episode = ep.episode,
                        movieTitleHint = currentMovie.name,
                        releaseYearHint = currentMovie.releaseYear,
                        catalogSourceHint = currentMovie.catalogSource
                    )
                } catch (_: Exception) {
                    emptyList<MovieStreamOption>() to 0
                }
                val finalStreams = if (tamilStreams.isNotEmpty() && (!lock1080p || tamilStreams.any { TorrentTrackersConfig.is1080pQuality(it.qualityLabel) })) {
                    tamilStreams
                } else {
                    try {
                        val allLangStreams = StremioMoviesRepository.fetchStreamsForMovie(
                            context = this@MoviesActivity,
                            movieId = currentMovie.id,
                            topicUrl = currentMovie.topicUrl,
                            imdbIdHint = currentMovie.imdbId,
                            tamilOnly = false,
                            season = ep.season,
                            episode = ep.episode,
                            movieTitleHint = currentMovie.name,
                            releaseYearHint = currentMovie.releaseYear,
                            catalogSourceHint = currentMovie.catalogSource
                        ).first
                        if (tamilStreams.isNotEmpty() && allLangStreams.isEmpty()) tamilStreams else allLangStreams
                    } catch (_: Exception) {
                        tamilStreams
                    }
                }
                if (isFinishing || isDestroyed) return@launch
                val chosen = TorrentTrackersConfig.selectSmartDefaultStream(
                    streams = finalStreams,
                    preferTamil = true,
                    category = currentPriorityCategory(),
                    lock1080p = lock1080p
                ) ?: if (lock1080p) {
                    null
                } else {
                    finalStreams.firstOrNull {
                        it.qualityLabel.equals(ep.qualityLabel, ignoreCase = true)
                    } ?: finalStreams.firstOrNull()
                }
                if (chosen != null) {
                    stopTrailerPlayback()
                    launchMoviePlayer(epMovie, chosen, finalStreams, lock1080p = lock1080p)
                } else {
                    Toast.makeText(
                        this@MoviesActivity,
                        if (lock1080p) {
                            "No 1080p source found for S${ep.season}E${ep.episode}. Play Video is locked to 1080p only."
                        } else {
                            "No playable sources found for S${ep.season}E${ep.episode} yet."
                        },
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }

        val episodeAdapter = MoviesEpisodeAdapter(
            onEpisodeDownloadClick = { ep ->
                val epMovie = currentMovie.copy(
                    id = "${currentMovie.id}_s${ep.season}e${ep.episode}",
                    name = "${currentMovie.name} S${ep.season}E${ep.episode.toString().padStart(2, '0')}"
                )
                if (!ep.resolveOnPlay) {
                    startDirectMovieDownload(epMovie, ep.toStreamOption())
                } else {
                    lifecycleScope.launch {
                        val (found, _) = runCatching {
                            StremioMoviesRepository.fetchStreamsForMovie(
                                context = this@MoviesActivity,
                                movieId = currentMovie.id,
                                topicUrl = currentMovie.topicUrl,
                                imdbIdHint = currentMovie.imdbId,
                                tamilOnly = true,
                                season = ep.season,
                                episode = ep.episode,
                                movieTitleHint = currentMovie.name,
                                releaseYearHint = currentMovie.releaseYear,
                                catalogSourceHint = currentMovie.catalogSource
                            )
                        }.getOrDefault(emptyList<MovieStreamOption>() to 0)
                        if (isFinishing || isDestroyed) return@launch
                        val chosen = TorrentTrackersConfig.selectSmartDefaultStream(
                            streams = found,
                            preferTamil = true,
                            category = currentPriorityCategory()
                        )
                        if (chosen != null) {
                            startDirectMovieDownload(epMovie, chosen)
                        } else {
                            Toast.makeText(
                                this@MoviesActivity,
                                "No downloadable source found for S${ep.season}E${ep.episode}.",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                }
            },
            onEpisodeClick = { ep -> playSeriesEpisode(ep) }
        )
        detail.rvMovieStreams.layoutManager = LinearLayoutManager(this)
        detail.rvMovieStreams.adapter = if (showRawSourcesMode) streamAdapter else episodeAdapter

        val tamilMvBelowAdapter = MoviesStreamAdapter(
            onStreamDownloadClick = { chosenStream ->
                startDirectMovieDownload(currentMovie, chosenStream)
            },
            onStreamClick = { chosenStream ->
                stopTrailerPlayback()
                launchMoviePlayer(currentMovie, chosenStream, allStreams)
            }
        )
        detail.rvTamilMvBelowStreams.layoutManager = LinearLayoutManager(this)
        detail.rvTamilMvBelowStreams.adapter = tamilMvBelowAdapter

        fun renderTamilMvBelowSection() {
            if (!isSeries || showRawSourcesMode) {
                detail.layoutTamilMvBelowSection.visibility = View.GONE
                return
            }
            detail.layoutTamilMvBelowSection.visibility = View.VISIBLE
            val tmvLinks = allStreams.filter { TorrentTrackersConfig.is1TamilMvStream(it) }
            if (tmvLinks.isNotEmpty()) {
                detail.tvTamilMvBelowCount.text = "${tmvLinks.size} Links"
                detail.tvTamilMvBelowStatus.visibility = View.GONE
                detail.rvTamilMvBelowStreams.visibility = View.VISIBLE
                tamilMvBelowAdapter.submitList(tmvLinks)
            } else if (!streamsFetchFinished) {
                detail.tvTamilMvBelowCount.text = "Loading..."
                detail.tvTamilMvBelowStatus.text = "Loading 1TamilMV direct & pack links..."
                detail.tvTamilMvBelowStatus.visibility = View.VISIBLE
                detail.rvTamilMvBelowStreams.visibility = View.GONE
            } else {
                detail.tvTamilMvBelowCount.text = "0 Links"
                detail.tvTamilMvBelowStatus.text = "No 1TamilMV links matched for this series right now."
                detail.tvTamilMvBelowStatus.visibility = View.VISIBLE
                detail.rvTamilMvBelowStreams.visibility = View.GONE
            }
        }

        fun getActiveSeasonEpisodes(): List<SeriesEpisodeOption> {
            val res = seriesResult ?: return emptyList()
            val activeSeason = selectedSeriesSeason ?: res.seasons.firstOrNull()
            return if (activeSeason != null) {
                res.episodes.filter { it.season == activeSeason }.ifEmpty { res.episodes }
            } else {
                res.episodes
            }
        }

        fun updateQuickPlayLabels() {
            if (isSeries && !showRawSourcesMode) {
                val target = TorrentTrackersConfig.selectStrict1080pSeriesTarget(
                    episodes = getActiveSeasonEpisodes(),
                    streams = allStreams,
                    preferTamil = true,
                    category = currentPriorityCategory()
                )
                val isLockedEmpty = streamsFetchFinished && episodesFetchFinished && target == null
                when (target) {
                    is TorrentTrackersConfig.Strict1080pSeriesTarget.Episode -> {
                        val ep = target.ep
                        val epSourceLower = ep.sourceAddon.orEmpty().lowercase(Locale.US)
                        val sourceLabel = when {
                            epSourceLower.contains("netmirror") -> "NetMirror"
                            epSourceLower.contains("isaidub") -> "isaiDub"
                            epSourceLower.contains("moviesda") -> "Moviesda"
                            epSourceLower.contains("1tamilmv") -> "1TamilMV"
                            else -> ""
                        }
                        val srcTag = if (sourceLabel.isNotBlank()) " ($sourceLabel)" else ""
                        detail.btnDetailQuickPlayTop.text = "▶ Ep ${ep.episode} · 1080p"
                        detail.btnDetailQuickPlayMain.text = "▶  Play Video · Ep ${ep.episode} · 1080p$srcTag"
                    }
                    is TorrentTrackersConfig.Strict1080pSeriesTarget.Stream -> {
                        val srcLabel = TorrentTrackersConfig.prioritySourceLabel(target.stream)
                        val srcTag = if (srcLabel.isNotBlank()) " ($srcLabel)" else ""
                        detail.btnDetailQuickPlayTop.text = "▶ 1080p"
                        detail.btnDetailQuickPlayMain.text = "▶  Play Video · 1080p$srcTag"
                    }
                    null -> {
                        detail.btnDetailQuickPlayTop.text = if (isLockedEmpty) "🔒 1080p" else "▶ 1080p"
                        detail.btnDetailQuickPlayMain.text = if (isLockedEmpty) {
                            "🔒  1080p Locked · Unavailable"
                        } else {
                            "▶  Play Video · Ep 1 (1080p)"
                        }
                    }
                }
                detail.btnDetailQuickPlayTop.isEnabled = !isLockedEmpty
                detail.btnDetailQuickPlayMain.isEnabled = !isLockedEmpty
                detail.btnDetailQuickPlayTop.alpha = if (isLockedEmpty) 0.65f else 1.0f
                detail.btnDetailQuickPlayMain.alpha = if (isLockedEmpty) 0.65f else 1.0f
            } else {
                val best = TorrentTrackersConfig.selectSmartDefaultStream(
                    streams = allStreams,
                    preferTamil = true,
                    category = currentPriorityCategory(),
                    lock1080p = true
                )
                val isLockedEmpty = streamsFetchFinished && best == null
                val srcLabel = best?.let { TorrentTrackersConfig.prioritySourceLabel(it) }.orEmpty()
                val srcTag = if (srcLabel.isNotBlank()) " ($srcLabel)" else ""
                val qLabel = best?.let { TorrentTrackersConfig.cleanQualityBadge(it.qualityLabel) } ?: "1080p"
                detail.btnDetailQuickPlayTop.text = when {
                    best != null -> "▶ $qLabel"
                    isLockedEmpty -> "🔒 1080p"
                    else -> "▶ 1080p"
                }
                detail.btnDetailQuickPlayMain.text = when {
                    best != null -> "▶  Play Video · $qLabel$srcTag"
                    isLockedEmpty -> "🔒  1080p Locked · Unavailable"
                    else -> "▶  Play Video (1080p)"
                }
                detail.btnDetailQuickPlayTop.isEnabled = !isLockedEmpty
                detail.btnDetailQuickPlayMain.isEnabled = !isLockedEmpty
                detail.btnDetailQuickPlayTop.alpha = if (isLockedEmpty) 0.65f else 1.0f
                detail.btnDetailQuickPlayMain.alpha = if (isLockedEmpty) 0.65f else 1.0f
            }
        }

        fun updateFilterChipsUi() {
            val activeText = Color.parseColor("#FFFFFF")
            val mutedText = Color.parseColor("#CBD5E1")

            fun styleChip(view: TextView, selected: Boolean) {
                view.setBackgroundResource(
                    if (selected) R.drawable.movies_bg_play_red else R.drawable.movies_bg_ott_pill
                )
                view.setTextColor(if (selected) activeText else mutedText)
            }

            styleChip(detail.chipStreamAll, activeFilter == "all")
            styleChip(detail.chipStreamFast, activeFilter == "fast")
            styleChip(detail.chipStreamPureTamil, activeFilter == "pure_tamil")
            styleChip(detail.chipStreamMultiAudio, activeFilter == "multi_audio")
            styleChip(detail.chipStream1080p, activeFilter == "1080p")
            styleChip(detail.chipStream4k, activeFilter == "4k")

            detail.chipToggleAllLangs.text =
                if (includeOtherAudio) "Showing All Audio ✓" else "Include Other Audio"
            detail.chipToggleAllLangs.setTextColor(
                Color.parseColor(if (includeOtherAudio) "#34D399" else "#22D3EE")
            )
        }

        fun applyStreamFilter() {
            updateFilterChipsUi()
            detail.rvMovieStreams.adapter = streamAdapter
            val filtered = when (activeFilter) {
                "fast" -> allStreams.filter { it.isFastRecommended || it.fastPlayScore >= 260 }
                    .sortedByDescending { it.fastPlayScore }
                "pure_tamil" -> allStreams.filter { it.isPureTamil }
                "multi_audio" -> allStreams.filter { it.isMultiAudio }
                "1080p" -> allStreams.filter { it.qualityLabel.equals("1080p", ignoreCase = true) }
                "4k" -> allStreams.filter {
                    it.qualityLabel.equals("4K", ignoreCase = true) ||
                        it.qualityLabel.equals("1440p", ignoreCase = true)
                }
                else -> allStreams
            }
            if (filtered.isEmpty()) {
                detail.rvMovieStreams.visibility = View.GONE
                detail.layoutStreamsEmpty.visibility = View.VISIBLE
                detail.tvStreamsEmptyMsg.text = if (allStreams.isEmpty()) {
                    if (totalBeforeFilter > 0 && !includeOtherAudio) {
                        "$totalBeforeFilter non-Tamil streams hidden. Tap 'Include Other Audio' above or Retry."
                    } else {
                        "No playable streams found from 1TamilMV, NetMirror, Moviesda, isaiDub, TorrentsDB, Torrentio or MediaFusion."
                    }
                } else {
                    "No streams match the selected filter. Tap All Tamil."
                }
            } else {
                detail.layoutStreamsEmpty.visibility = View.GONE
                detail.rvMovieStreams.visibility = View.VISIBLE
                streamAdapter.submitList(filtered)
            }
        }

        fun fetchStreams(forceRefresh: Boolean = false) {
            detailStreamsJob?.cancel()
            streamsFetchFinished = false
            if (showRawSourcesMode) {
                detail.tvStreamsLoadingMsg.text = when (currentPriorityCategory()) {
                    TorrentTrackersConfig.ContentPriorityCategory.DUBBED_SERIES ->
                        "Fetching NetMirror, isaiDub, 1TamilMV links & torrents..."
                    TorrentTrackersConfig.ContentPriorityCategory.TAMIL_SERIES ->
                        "Fetching NetMirror, Moviesda, 1TamilMV links & torrents..."
                    TorrentTrackersConfig.ContentPriorityCategory.MOVIE ->
                        "Fetching NetMirror, 1TamilMV direct/magnet links & torrents..."
                }
                detail.layoutStreamsLoading.visibility = View.VISIBLE
                detail.layoutStreamsEmpty.visibility = View.GONE
                detail.rvMovieStreams.visibility = View.GONE
            } else {
                renderTamilMvBelowSection()
            }

            detailStreamsJob = lifecycleScope.launch {
                val (streams, rawTotal) = try {
                    StremioMoviesRepository.fetchStreamsForMovie(
                        context = this@MoviesActivity,
                        movieId = currentMovie.id,
                        topicUrl = currentMovie.topicUrl,
                        imdbIdHint = currentMovie.imdbId,
                        tamilOnly = !includeOtherAudio,
                        movieTitleHint = currentMovie.name,
                        releaseYearHint = currentMovie.releaseYear,
                        catalogSourceHint = currentMovie.catalogSource,
                        forceRefresh = forceRefresh
                    )
                } catch (_: Exception) {
                    emptyList<MovieStreamOption>() to 0
                }
                if (!isDetailPageOpen || detailSessionToken != session) return@launch
                allStreams = streams
                streamsFetchFinished = true
                totalBeforeFilter = rawTotal
                if (showRawSourcesMode) {
                    detail.layoutStreamsLoading.visibility = View.GONE
                    applyStreamFilter()
                }
                updateQuickPlayLabels()
                renderTamilMvBelowSection()
            }
        }

        fun createSmallPillChip(label: String, selected: Boolean, onClick: () -> Unit): TextView {
            val density = resources.displayMetrics.density
            val tv = TextView(this)
            tv.text = label
            tv.textSize = 11.5f
            tv.setTypeface(null, android.graphics.Typeface.BOLD)
            tv.gravity = android.view.Gravity.CENTER
            tv.setPadding((12f * density).toInt(), 0, (12f * density).toInt(), 0)
            tv.setBackgroundResource(
                if (selected) R.drawable.movies_bg_play_red else R.drawable.movies_bg_ott_pill
            )
            tv.setTextColor(Color.parseColor(if (selected) "#FFFFFF" else "#CBD5E1"))
            val lp = android.widget.LinearLayout.LayoutParams(
                android.widget.LinearLayout.LayoutParams.WRAP_CONTENT,
                (30f * density).toInt()
            ).apply {
                marginEnd = (6f * density).toInt()
            }
            tv.layoutParams = lp
            tv.isClickable = true
            tv.isFocusable = true
            tv.setOnClickListener { onClick() }
            return tv
        }

        var fetchSeriesEpisodes: ((String, Boolean) -> Unit)? = null

        fun renderSeriesEpisodesUi() {
            val res = seriesResult
            detail.layoutSeriesControls.visibility = if (isSeries) View.VISIBLE else View.GONE
            detail.scrollStreamFilters.visibility =
                if (showRawSourcesMode) View.VISIBLE else View.GONE
            detail.btnSeriesToggleMode.text = if (showRawSourcesMode) "Episodes List" else "All Sources"

            if (showRawSourcesMode) {
                detail.tvSeriesFallbackMsg.visibility = View.GONE
                detail.scrollSeriesQualities.visibility = View.GONE
                detail.scrollSeriesSeasons.visibility = View.GONE
                detail.scrollSeriesEpRanges.visibility = View.GONE
                detail.tvSeriesQualityStatus.text = "All Raw Sources"
                updateQuickPlayLabels()
                renderTamilMvBelowSection()
                return
            }

            renderTamilMvBelowSection()
            if (res == null) return

            val defaultTag = if (res.selectedQuality.equals("1080p", ignoreCase = true)) {
                "1080p Full HD (Default)"
            } else {
                res.selectedQuality
            }
            detail.tvSeriesQualityStatus.text =
                "Episodes (${res.episodes.size}) · $defaultTag"

            if (res.usedFallbackQuality && !res.fallbackMessage.isNullOrBlank()) {
                detail.tvSeriesFallbackMsg.visibility = View.VISIBLE
                detail.tvSeriesFallbackMsg.text = "⚠ ${res.fallbackMessage}"
            } else {
                detail.tvSeriesFallbackMsg.visibility = View.GONE
            }

            detail.llSeriesQualityChips.removeAllViews()
            if (res.availableQualities.isNotEmpty()) {
                detail.scrollSeriesQualities.visibility = View.VISIBLE
                for (q in res.availableQualities) {
                    val isSelected = q.equals(res.selectedQuality, ignoreCase = true)
                    val label = if (q.equals("1080p", ignoreCase = true)) "1080p ★" else q
                    detail.llSeriesQualityChips.addView(
                        createSmallPillChip(label, isSelected) {
                            if (!q.equals(res.selectedQuality, ignoreCase = true)) {
                                requestedSeriesQuality = q
                                fetchSeriesEpisodes?.invoke(q, false)
                            }
                        }
                    )
                }
            } else {
                detail.scrollSeriesQualities.visibility = View.GONE
            }

            val seasons = res.seasons.sorted()
            if (seasons.isNotEmpty()) {
                if (selectedSeriesSeason == null || !seasons.contains(selectedSeriesSeason)) {
                    selectedSeriesSeason = seasons.first()
                    selectedEpRangeIdx = 0
                }
                detail.llSeriesSeasonChips.removeAllViews()
                detail.scrollSeriesSeasons.visibility = View.VISIBLE
                for (s in seasons) {
                    val count = res.episodes.count { it.season == s }
                    val sLabel = if (count > 0) "Season $s ($count)" else "Season $s"
                    detail.llSeriesSeasonChips.addView(
                        createSmallPillChip(sLabel, s == selectedSeriesSeason) {
                            if (selectedSeriesSeason != s) {
                                selectedSeriesSeason = s
                                selectedEpRangeIdx = 0
                                renderSeriesEpisodesUi()
                            }
                        }
                    )
                }
            } else {
                selectedSeriesSeason = seasons.firstOrNull()
                detail.scrollSeriesSeasons.visibility = View.GONE
            }

            val seasonEpisodes = if (selectedSeriesSeason != null && seasons.size > 1) {
                res.episodes.filter { it.season == selectedSeriesSeason }
            } else {
                res.episodes
            }.sortedWith(compareBy<SeriesEpisodeOption> { it.season }.thenBy { it.episode })

            val epRangeSize = 24
            val displayedEpisodes = if (seasonEpisodes.size > epRangeSize) {
                val chunkCount = (seasonEpisodes.size + epRangeSize - 1) / epRangeSize
                selectedEpRangeIdx = selectedEpRangeIdx.coerceIn(0, chunkCount - 1)
                detail.llSeriesEpRangeChips.removeAllViews()
                detail.scrollSeriesEpRanges.visibility = View.VISIBLE
                for (cIdx in 0 until chunkCount) {
                    val fromIdx = cIdx * epRangeSize
                    val toIdx = minOf(seasonEpisodes.size, fromIdx + epRangeSize)
                    val firstNum = seasonEpisodes[fromIdx].episode
                    val lastNum = seasonEpisodes[toIdx - 1].episode
                    val label = if (firstNum == lastNum) "Ep $firstNum" else "$firstNum–$lastNum"
                    detail.llSeriesEpRangeChips.addView(
                        createSmallPillChip(label, cIdx == selectedEpRangeIdx) {
                            if (selectedEpRangeIdx != cIdx) {
                                selectedEpRangeIdx = cIdx
                                renderSeriesEpisodesUi()
                            }
                        }
                    )
                }
                val start = selectedEpRangeIdx * epRangeSize
                seasonEpisodes.subList(start, minOf(seasonEpisodes.size, start + epRangeSize))
            } else {
                selectedEpRangeIdx = 0
                detail.scrollSeriesEpRanges.visibility = View.GONE
                seasonEpisodes
            }

            updateQuickPlayLabels()
            detail.rvMovieStreams.adapter = episodeAdapter
            if (displayedEpisodes.isEmpty()) {
                detail.rvMovieStreams.visibility = View.GONE
                detail.layoutStreamsEmpty.visibility = View.VISIBLE
                detail.tvStreamsEmptyMsg.text =
                    res.fallbackMessage ?: "No episode pack found. Tap 'All Sources' above to view all torrent links."
            } else {
                detail.layoutStreamsEmpty.visibility = View.GONE
                detail.rvMovieStreams.visibility = View.VISIBLE
                episodeAdapter.submitList(displayedEpisodes)
            }
        }

        fetchSeriesEpisodes = { quality, forceRefresh ->
            detailEpisodesJob?.cancel()
            episodesFetchFinished = false
            detail.layoutSeriesControls.visibility = View.VISIBLE
            detail.scrollStreamFilters.visibility = View.GONE
            detail.tvStreamsLoadingMsg.text =
                if (currentPriorityCategory() == TorrentTrackersConfig.ContentPriorityCategory.DUBBED_SERIES) {
                    "Loading $quality episodes (NetMirror -> isaiDub -> 1TamilMV below)..."
                } else {
                    "Loading $quality episodes (NetMirror -> Moviesda -> 1TamilMV below)..."
                }
            detail.layoutStreamsLoading.visibility = View.VISIBLE
            detail.layoutStreamsEmpty.visibility = View.GONE
            detail.rvMovieStreams.visibility = View.GONE

            detailEpisodesJob = lifecycleScope.launch {
                val res = try {
                    StremioMoviesRepository.fetchSeriesEpisodes(
                        seriesId = currentMovie.id,
                        topicUrl = currentMovie.topicUrl,
                        requestedQuality = quality,
                        context = this@MoviesActivity,
                        forceRefresh = forceRefresh,
                        titleHint = currentMovie.name,
                        yearHint = currentMovie.releaseYear,
                        catalogSourceHint = currentMovie.catalogSource,
                        imdbIdHint = currentMovie.imdbId
                    )
                } catch (_: Exception) {
                    SeriesEpisodesResult(
                        seriesId = currentMovie.id,
                        requestedQuality = quality,
                        selectedQuality = quality,
                        usedFallbackQuality = false,
                        fallbackMessage = "Unable to load episode pack. Tap All Sources or Retry."
                    )
                }
                if (!isDetailPageOpen || detailSessionToken != session) return@launch
                seriesResult = res
                episodesFetchFinished = true
                detail.layoutStreamsLoading.visibility = View.GONE
                if (!showRawSourcesMode) {
                    renderSeriesEpisodesUi()
                } else {
                    updateQuickPlayLabels()
                }
            }
        }

        fun fetchAndPlayTrailers(movieForTrailer: MovieCatalogItem) {
            detailTrailerJob?.cancel()
            detail.layoutTrailerLoading.visibility = View.VISIBLE
            detail.layoutTrailerFallback.visibility = View.GONE
            detail.layoutTrailerInfoBar.visibility = View.GONE
            detail.layoutTrailerSwitcher.visibility = View.GONE
            detail.webTrailerPlayer.visibility = View.GONE
            detail.tvTrailerLoadingMsg.text = if (tamilAudioOnly || movieForTrailer.hasTamilAudio) {
                "Finding official Tamil trailer..."
            } else {
                "Finding official trailer..."
            }

            detailTrailerJob = lifecycleScope.launch {
                val trailers = try {
                    MovieTrailersRepository.resolveTrailersForMovie(
                        movie = movieForTrailer,
                        requireTamilOnly = tamilAudioOnly || movieForTrailer.hasTamilAudio
                    )
                } catch (_: Exception) {
                    emptyList()
                }
                if (!isDetailPageOpen || detailSessionToken != session) return@launch

                activeTrailerList = trailers
                if (trailers.isEmpty()) {
                    detail.layoutTrailerLoading.visibility = View.GONE
                    detail.webTrailerPlayer.visibility = View.GONE
                    detail.layoutTrailerInfoBar.visibility = View.GONE
                    detail.layoutTrailerSwitcher.visibility = View.GONE
                    detail.layoutTrailerFallback.visibility = View.VISIBLE
                    detail.tvTrailerFallbackTitle.text = "No Tamil trailer found on YouTube"
                    detail.tvTrailerFallbackSub.text =
                        "Search manually on YouTube or start streaming the movie right below."
                    detail.btnTrailerFallbackMirror.visibility = View.GONE
                    return@launch
                }

                val first = trailers.first()
                if (trailers.size > 1) {
                    detail.layoutTrailerSwitcher.visibility = View.VISIBLE
                    detail.tvTrailerSwitcherHeader.text = "Trailers & Teasers (${trailers.size})"
                } else {
                    detail.layoutTrailerSwitcher.visibility = View.GONE
                }
                trailerAdapter.submitList(trailers, first.ytId)
                playTrailerInWebView(first, resetMirror = true)
            }
        }

        val quickPlayHandler = View.OnClickListener {
            stopTrailerPlayback()
            if (isSeries && !showRawSourcesMode) {
                val target = TorrentTrackersConfig.selectStrict1080pSeriesTarget(
                    episodes = getActiveSeasonEpisodes(),
                    streams = allStreams,
                    preferTamil = true,
                    category = currentPriorityCategory()
                )
                when (target) {
                    is TorrentTrackersConfig.Strict1080pSeriesTarget.Episode -> {
                        playSeriesEpisode(target.ep, lock1080p = true)
                    }
                    is TorrentTrackersConfig.Strict1080pSeriesTarget.Stream -> {
                        launchMoviePlayer(currentMovie, target.stream, allStreams, lock1080p = true)
                    }
                    null -> {
                        if (streamsFetchFinished && episodesFetchFinished) {
                            Toast.makeText(
                                this@MoviesActivity,
                                "1080p video is not available for ${currentMovie.name}. Play Video is locked to 1080p only.",
                                Toast.LENGTH_LONG
                            ).show()
                        } else {
                            quickPlayHeroMovie(currentMovie)
                        }
                    }
                }
            } else {
                val best = TorrentTrackersConfig.selectSmartDefaultStream(
                    streams = allStreams,
                    preferTamil = true,
                    category = currentPriorityCategory(),
                    lock1080p = true
                )
                if (best != null) {
                    launchMoviePlayer(currentMovie, best, allStreams, lock1080p = true)
                } else if (streamsFetchFinished) {
                    Toast.makeText(
                        this@MoviesActivity,
                        "1080p video is not available for ${currentMovie.name}. Play Video is locked to 1080p only.",
                        Toast.LENGTH_LONG
                    ).show()
                } else {
                    quickPlayHeroMovie(currentMovie)
                }
            }
        }

        detail.btnDetailBack.setOnClickListener { closeMovieDetail() }
        detail.btnDetailQuickPlayTop.setOnClickListener(quickPlayHandler)
        detail.btnDetailQuickPlayMain.setOnClickListener(quickPlayHandler)

        detail.btnTrailerReload.setOnClickListener {
            activeTrailerItem?.let { playTrailerInWebView(it, resetMirror = false) }
        }
        detail.btnTrailerMirrorToggle.setOnClickListener {
            val cur = activeTrailerItem ?: return@setOnClickListener
            trailerUseNoCookieMirror = !trailerUseNoCookieMirror
            playTrailerInWebView(cur, resetMirror = false)
        }
        detail.btnTrailerOpenYoutube.setOnClickListener {
            val url = activeTrailerItem?.watchUrl ?: run {
                val q = URLEncoder.encode(
                    "${MovieTrailersRepository.cleanMovieTitleForTrailer(currentMovie.name)} tamil official trailer",
                    "UTF-8"
                )
                "https://www.youtube.com/results?search_query=$q"
            }
            openExternalYoutubeUrl(url)
        }
        detail.btnTrailerFallbackMirror.setOnClickListener {
            val cur = activeTrailerItem ?: return@setOnClickListener
            trailerUseNoCookieMirror = !trailerUseNoCookieMirror
            playTrailerInWebView(cur, resetMirror = false)
        }
        detail.btnTrailerFallbackYoutube.setOnClickListener {
            val url = activeTrailerItem?.watchUrl ?: run {
                val q = URLEncoder.encode(
                    "${MovieTrailersRepository.cleanMovieTitleForTrailer(currentMovie.name)} tamil official trailer",
                    "UTF-8"
                )
                "https://www.youtube.com/results?search_query=$q"
            }
            openExternalYoutubeUrl(url)
        }

        detail.btnSeriesToggleMode.setOnClickListener {
            showRawSourcesMode = !showRawSourcesMode
            if (showRawSourcesMode) {
                renderSeriesEpisodesUi()
                if (allStreams.isEmpty()) {
                    fetchStreams()
                } else {
                    applyStreamFilter()
                }
            } else {
                if (seriesResult == null) {
                    fetchSeriesEpisodes?.invoke(requestedSeriesQuality, false)
                } else {
                    renderSeriesEpisodesUi()
                }
            }
        }

        detail.chipStreamAll.setOnClickListener {
            activeFilter = "all"
            applyStreamFilter()
        }
        detail.chipStreamFast.setOnClickListener {
            activeFilter = "fast"
            applyStreamFilter()
        }
        detail.chipStreamPureTamil.setOnClickListener {
            activeFilter = "pure_tamil"
            applyStreamFilter()
        }
        detail.chipStreamMultiAudio.setOnClickListener {
            activeFilter = "multi_audio"
            applyStreamFilter()
        }
        detail.chipStream1080p.setOnClickListener {
            activeFilter = "1080p"
            applyStreamFilter()
        }
        detail.chipStream4k.setOnClickListener {
            activeFilter = "4k"
            applyStreamFilter()
        }
        detail.chipToggleAllLangs.setOnClickListener {
            includeOtherAudio = !includeOtherAudio
            updateFilterChipsUi()
            fetchStreams()
        }
        detail.btnRetryStreams.setOnClickListener {
            if (isSeries && !showRawSourcesMode) {
                fetchSeriesEpisodes?.invoke(requestedSeriesQuality, true)
                fetchStreams(forceRefresh = true)
            } else {
                activeFilter = "all"
                fetchStreams(forceRefresh = true)
            }
        }
        detail.btnRefreshStreams.setOnClickListener {
            if (isSeries && !showRawSourcesMode) {
                fetchSeriesEpisodes?.invoke(requestedSeriesQuality, true)
                fetchStreams(forceRefresh = true)
            } else {
                fetchStreams(forceRefresh = true)
            }
        }

        bindMovieHeader(initialMovie)
        updateFilterChipsUi()
        updateQuickPlayLabels()
        renderTamilMvBelowSection()

        // Enrich metadata from Cinemeta while loading trailers & multi-source streams in parallel
        detailMetaJob = lifecycleScope.launch {
            val enriched = StremioMoviesRepository.fetchMovieDetails(initialMovie)
            if (isDetailPageOpen && detailSessionToken == session) {
                currentMovie = enriched
                bindMovieHeader(enriched)
                updateQuickPlayLabels()
            }
        }
        fetchAndPlayTrailers(initialMovie)
        if (isSeries) {
            fetchSeriesEpisodes?.invoke("1080p", false)
            fetchStreams()
        } else {
            fetchStreams()
        }
    }

    private fun launchMoviePlayer(
        movie: MovieCatalogItem,
        stream: MovieStreamOption,
        backupPool: List<MovieStreamOption> = emptyList(),
        lock1080p: Boolean = false
    ) {
        if (isFinishing || isDestroyed || isLaunchingPlayer) return
        if (lock1080p && !TorrentTrackersConfig.is1080pQuality(stream.qualityLabel)) {
            Toast.makeText(
                this,
                "1080p video is not available. Play Video is locked to 1080p only.",
                Toast.LENGTH_LONG
            ).show()
            return
        }
        stopTrailerPlayback()
        val orderedCandidates = buildList {
            val seen = HashSet<String>()
            fun push(opt: MovieStreamOption) {
                if (lock1080p && !TorrentTrackersConfig.is1080pQuality(opt.qualityLabel)) return
                val cand = opt.toPlaybackCandidate()
                if (!cand.isPlayable) return
                val dedupKey = cand.directUrl
                    ?: cand.pendingResolveUrl
                    ?: "${cand.infoHash.orEmpty().lowercase(Locale.US)}:${cand.fileIdx}"
                if (seen.add(dedupKey)) {
                    add(cand)
                }
            }
            push(stream)
            for (alt in backupPool) {
                if (size >= 6) break
                push(alt)
            }
        }
        if (orderedCandidates.isEmpty()) {
            Toast.makeText(
                this,
                if (lock1080p) "No playable 1080p source found." else "This stream source has no playable link or magnet.",
                Toast.LENGTH_SHORT
            ).show()
            return
        }
        isLaunchingPlayer = true
        try {
            val intent = InternalIntentGuard.stamp(Intent(this, PlayerActivity::class.java).apply {
                putExtra(PlayerActivity.EXTRA_IS_MOVIE_MODE, true)
                putExtra(PlayerActivity.EXTRA_IS_AUDIO, false)
                putExtra(PlayerActivity.EXTRA_IS_LIVE_TV, false)
                putExtra(PlayerActivity.EXTRA_TITLE, movie.name)
                putExtra(PlayerActivity.EXTRA_MOVIE_ID, movie.id)
                putExtra(PlayerActivity.EXTRA_MOVIE_POSTER_URL, movie.posterUrl)
                putExtra(PlayerActivity.EXTRA_MOVIE_BACKDROP_URL, movie.backgroundUrl)
                putExtra(PlayerActivity.EXTRA_MOVIE_YEAR, movie.releaseYear)
                putExtra(PlayerActivity.EXTRA_MOVIE_DESC, movie.description)
                putExtra(PlayerActivity.EXTRA_MOVIE_STREAM_TITLE, stream.displayTitle)
                putExtra(
                    PlayerActivity.EXTRA_MOVIE_CANDIDATES_JSON,
                    MoviePlaybackCandidate.toJsonArrayString(orderedCandidates)
                )
            })
            startActivity(intent)
        } catch (e: Throwable) {
            isLaunchingPlayer = false
            Toast.makeText(
                this,
                "Unable to open player: ${e.message ?: "unexpected error"}",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    private fun startDirectMovieDownload(
        movie: MovieCatalogItem,
        stream: MovieStreamOption
    ) {
        if (isFinishing || isDestroyed) return
        val isMoviesda = !stream.pendingResolveUrl.isNullOrBlank() &&
            (stream.sourceAddon.contains("Moviesda", ignoreCase = true) ||
                MoviesdaDirectResolver.isMoviesdaRelatedUrl(stream.pendingResolveUrl))
        val isIsaiDub = !isMoviesda && !stream.pendingResolveUrl.isNullOrBlank() &&
            (stream.sourceAddon.contains("isaiDub", ignoreCase = true) ||
                IsaiDubDirectResolver.isIsaiDubRelatedUrl(stream.pendingResolveUrl))
        Toast.makeText(
            this,
            when {
                isMoviesda -> "Fetching direct MP4 link from Moviesda for ${movie.name}..."
                isIsaiDub -> "Fetching direct MP4 link from isaiDub for ${movie.name}..."
                else -> "Preparing secure download for ${movie.name}..."
            },
            Toast.LENGTH_SHORT
        ).show()

        lifecycleScope.launch {
            val target = try {
                StremioMoviesRepository.resolveDirectDownloadTarget(movie.name, stream)
            } catch (_: Exception) {
                null
            }
            if (isFinishing || isDestroyed) return@launch
            if (target == null) {
                Toast.makeText(
                    this@MoviesActivity,
                    "Direct file unavailable or requires browser CAPTCHA. Try another direct source.",
                    Toast.LENGTH_LONG
                ).show()
                return@launch
            }

            val parsedUri = runCatching { Uri.parse(target.finalUrl) }.getOrNull()
            val scheme = parsedUri?.scheme?.lowercase(Locale.US)
            val isPublicTarget = withContext(Dispatchers.IO) {
                MoviesNetworkClient.isSafePublicHttpUrl(target.finalUrl)
            }
            if (parsedUri == null || (scheme != "http" && scheme != "https") || !isPublicTarget) {
                Toast.makeText(this@MoviesActivity, "Blocked unsafe download link.", Toast.LENGTH_SHORT).show()
                return@launch
            }

            try {
                val dm = getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
                if (dm == null) {
                    Toast.makeText(this@MoviesActivity, "System DownloadManager unavailable.", Toast.LENGTH_SHORT).show()
                    return@launch
                }
                val safeUa = target.userAgent.replace("\r", "").replace("\n", "").trim()
                val req = DownloadManager.Request(parsedUri)
                    .setTitle(target.safeFilename)
                    .setDescription("${movie.name} (${stream.qualityLabel})")
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, target.safeFilename)
                    .setAllowedOverMetered(true)
                    .setAllowedOverRoaming(true)
                    .addRequestHeader("User-Agent", safeUa)
                target.cookieHeader
                    ?.takeIf { it.isNotBlank() && !it.contains('\r') && !it.contains('\n') }
                    ?.let { req.addRequestHeader("Cookie", it) }
                target.referer
                    ?.takeIf { it.isNotBlank() && !it.contains('\r') && !it.contains('\n') }
                    ?.let { req.addRequestHeader("Referer", it) }

                dm.enqueue(req)
                Toast.makeText(
                    this@MoviesActivity,
                    "Downloading ${target.safeFilename} to Downloads",
                    Toast.LENGTH_LONG
                ).show()
            } catch (e: Exception) {
                Toast.makeText(
                    this@MoviesActivity,
                    "Download could not start: ${e.message ?: "storage error"}",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    companion object {
        private const val SLIDE_INTERVAL_MS = 5_000L
        private const val AUTO_SYNC_INTERVAL_MS = 90_000L
    }
}
