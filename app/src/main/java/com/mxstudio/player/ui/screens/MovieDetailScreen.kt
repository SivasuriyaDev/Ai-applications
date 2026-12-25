package com.mxstudio.player.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.HighQuality
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.mxstudio.player.model.MovieCatalogItem
import com.mxstudio.player.model.MovieStreamOption
import com.mxstudio.player.model.MovieTrailerItem
import com.mxstudio.player.ui.MxUiState
import com.mxstudio.player.ui.theme.MxAmber
import com.mxstudio.player.ui.theme.MxBorder
import com.mxstudio.player.ui.theme.MxCanvas
import com.mxstudio.player.ui.theme.MxCyan
import com.mxstudio.player.ui.theme.MxEmerald
import com.mxstudio.player.ui.theme.MxSurface1
import com.mxstudio.player.ui.theme.MxSurface2
import com.mxstudio.player.ui.theme.MxTextMuted
import com.mxstudio.player.ui.theme.MxTextPrimary
import com.mxstudio.player.ui.theme.MxTextSecondary

@Composable
fun MovieDetailScreen(
    movie: MovieCatalogItem,
    uiState: MxUiState,
    onBack: () -> Unit,
    onPlayStream: (MovieStreamOption, List<MovieStreamOption>) -> Unit,
    onPlayTrailer: (MovieTrailerItem) -> Unit
) {
    BackHandler { onBack() }

    var qualityFilter by remember { mutableStateOf("All") }
    var tamilOnlyFilter by remember { mutableStateOf(false) }
    var selectedSeason by remember(uiState.movieSeasons) {
        mutableIntStateOf(uiState.movieSeasons.firstOrNull() ?: 1)
    }

    val filteredStreams = remember(uiState.movieStreams, qualityFilter, tamilOnlyFilter) {
        uiState.movieStreams.filter { st ->
            val qOk = qualityFilter == "All" || st.qualityLabel.contains(qualityFilter, true)
            val lOk = !tamilOnlyFilter || st.isTamilOrDual || st.isPureTamil
            qOk && lOk
        }
    }

    val seasonEpisodes = remember(uiState.movieEpisodes, selectedSeason) {
        uiState.movieEpisodes.filter { it.season == selectedSeason }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MxCanvas)
    ) {
        LazyColumn(
            contentPadding = PaddingValues(bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            // Hero Backdrop + Poster
            item {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(300.dp)
                ) {
                    val bg = movie.backgroundUrl ?: movie.posterUrl
                    if (!bg.isNullOrBlank()) {
                        AsyncImage(
                            model = bg,
                            contentDescription = movie.name,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(
                                Brush.verticalGradient(
                                    listOf(
                                        Color.Black.copy(alpha = 0.4f),
                                        MxCanvas.copy(alpha = 0.72f),
                                        MxCanvas
                                    )
                                )
                            )
                    )
                    IconButton(
                        onClick = onBack,
                        modifier = Modifier
                            .align(Alignment.TopStart)
                            .padding(12.dp)
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.55f))
                            .testTag("movie_detail_back")
                    ) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                    }
                    Row(
                        verticalAlignment = Alignment.Bottom,
                        modifier = Modifier
                            .align(Alignment.BottomStart)
                            .padding(16.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .width(104.dp)
                                .aspectRatio(2f / 3f)
                                .clip(RoundedCornerShape(12.dp))
                                .background(MxSurface2)
                        ) {
                            if (!movie.posterUrl.isNullOrBlank()) {
                                AsyncImage(
                                    model = movie.posterUrl,
                                    contentDescription = movie.name,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize()
                                )
                            } else {
                                Icon(Icons.Filled.Movie, contentDescription = null, tint = MxAmber, modifier = Modifier.align(Alignment.Center))
                            }
                        }
                        Spacer(Modifier.width(14.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = movie.name,
                                color = Color.White,
                                style = MaterialTheme.typography.headlineSmall,
                                fontWeight = FontWeight.Bold,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                            Spacer(Modifier.height(6.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                movie.imdbRating?.let { r ->
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Icon(Icons.Filled.Star, contentDescription = null, tint = MxAmber, modifier = Modifier.size(15.dp))
                                        Spacer(Modifier.width(3.dp))
                                        Text(r, color = MxAmber, style = MaterialTheme.typography.labelLarge)
                                    }
                                }
                                movie.releaseYear?.let { Text(it, color = MxTextSecondary, style = MaterialTheme.typography.bodySmall) }
                                movie.runtime?.let { Text(it, color = MxTextSecondary, style = MaterialTheme.typography.bodySmall) }
                            }
                            Spacer(Modifier.height(6.dp))
                            if (movie.genres.isNotEmpty()) {
                                Text(
                                    text = movie.genres.joinToString(" · "),
                                    color = MxCyan,
                                    style = MaterialTheme.typography.labelSmall,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }

            // Watch Now CTA + Overview
            item {
                Column(modifier = Modifier.padding(horizontal = 16.dp)) {
                    val primaryStream = filteredStreams.firstOrNull() ?: uiState.movieStreams.firstOrNull()
                    Button(
                        onClick = {
                            if (primaryStream != null) {
                                onPlayStream(primaryStream, uiState.movieStreams)
                            }
                        },
                        enabled = primaryStream != null && uiState.resolvingStreamId == null,
                        colors = ButtonDefaults.buttonColors(containerColor = MxAmber, contentColor = MxCanvas),
                        modifier = Modifier.fillMaxWidth().testTag("movie_watch_now_btn")
                    ) {
                        if (uiState.resolvingStreamId != null) {
                            CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = MxCanvas)
                            Spacer(Modifier.width(8.dp))
                            Text("Extracting Direct Stream...")
                        } else {
                            Icon(Icons.Filled.PlayArrow, contentDescription = null)
                            Spacer(Modifier.width(6.dp))
                            Text(
                                if (primaryStream != null) {
                                    "Watch Now (${primaryStream.qualityLabel} · ${primaryStream.audioLabel})"
                                } else if (uiState.movieDetailLoading) {
                                    "Scanning Mirrors & Streams..."
                                } else {
                                    "No Direct Streams Found"
                                }
                            )
                        }
                    }
                    movie.description?.takeIf { it.isNotBlank() }?.let { desc ->
                        Spacer(Modifier.height(10.dp))
                        Text(desc, color = MxTextSecondary, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }

            if (uiState.movieDetailLoading) {
                item {
                    LinearProgressIndicator(
                        color = MxCyan,
                        trackColor = MxSurface2,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)
                    )
                }
            }

            // Trailers
            if (uiState.movieTrailers.isNotEmpty()) {
                item {
                    Column {
                        Text(
                            text = uiState.strings.watchTrailer,
                            color = MxTextPrimary,
                            style = MaterialTheme.typography.titleMedium,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                        )
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = 16.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            items(uiState.movieTrailers, key = { it.id }) { tr ->
                                Surface(
                                    color = MxSurface1,
                                    shape = RoundedCornerShape(12.dp),
                                    border = BorderStroke(1.dp, MxBorder),
                                    modifier = Modifier
                                        .width(210.dp)
                                        .clickable { onPlayTrailer(tr) }
                                        .testTag("movie_trailer_${tr.id}")
                                ) {
                                    Column {
                                        Box(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .height(112.dp)
                                        ) {
                                            AsyncImage(
                                                model = tr.thumbnailUrl,
                                                contentDescription = tr.title,
                                                contentScale = ContentScale.Crop,
                                                modifier = Modifier.fillMaxSize()
                                            )
                                            Box(
                                                modifier = Modifier
                                                    .align(Alignment.Center)
                                                    .size(38.dp)
                                                    .clip(CircleShape)
                                                    .background(Color.Black.copy(alpha = 0.65f)),
                                                contentAlignment = Alignment.Center
                                            ) {
                                                Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = MxAmber)
                                            }
                                        }
                                        Text(
                                            text = tr.title,
                                            color = MxTextPrimary,
                                            style = MaterialTheme.typography.labelMedium,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.padding(8.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Web Series Seasons & Episodes
            if (movie.isSeries && uiState.movieSeasons.isNotEmpty()) {
                item {
                    Column(modifier = Modifier.padding(horizontal = 16.dp)) {
                        Text("Episodes", color = MxTextPrimary, style = MaterialTheme.typography.titleMedium)
                        Spacer(Modifier.height(6.dp))
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(uiState.movieSeasons) { s ->
                                FilterChip(
                                    selected = selectedSeason == s,
                                    onClick = { selectedSeason = s },
                                    label = { Text("Season $s") },
                                    colors = FilterChipDefaults.filterChipColors(
                                        selectedContainerColor = MxCyan.copy(alpha = 0.2f),
                                        selectedLabelColor = MxCyan
                                    )
                                )
                            }
                        }
                    }
                }
                items(seasonEpisodes, key = { it.id }) { ep ->
                    Surface(
                        color = MxSurface1,
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, MxBorder),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp)
                            .clickable { onPlayStream(ep.stream, seasonEpisodes.map { it.stream }) }
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(12.dp)
                        ) {
                            Text(
                                text = "E${ep.episode}",
                                color = MxCyan,
                                style = MaterialTheme.typography.titleSmall,
                                modifier = Modifier.width(40.dp)
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = ep.episodeTitle ?: ep.label,
                                    color = MxTextPrimary,
                                    style = MaterialTheme.typography.titleSmall,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = "${ep.qualityLabel} · ${ep.audioLabel}",
                                    color = MxTextMuted,
                                    style = MaterialTheme.typography.bodySmall
                                )
                            }
                            Icon(Icons.Filled.PlayArrow, contentDescription = "Play episode", tint = MxAmber)
                        }
                    }
                }
            }

            // Stream Links Filter + List
            item {
                Column(modifier = Modifier.padding(horizontal = 16.dp)) {
                    Text(
                        text = "Available Stream Servers (${filteredStreams.size})",
                        color = MxTextPrimary,
                        style = MaterialTheme.typography.titleMedium
                    )
                    Spacer(Modifier.height(6.dp))
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(listOf("All", "1080p", "720p")) { q ->
                            FilterChip(
                                selected = qualityFilter == q,
                                onClick = { qualityFilter = q },
                                label = { Text(q) },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = MxAmber.copy(alpha = 0.2f),
                                    selectedLabelColor = MxAmber
                                )
                            )
                        }
                        item {
                            FilterChip(
                                selected = tamilOnlyFilter,
                                onClick = { tamilOnlyFilter = !tamilOnlyFilter },
                                label = { Text("Tamil Only") },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = MxEmerald.copy(alpha = 0.2f),
                                    selectedLabelColor = MxEmerald
                                )
                            )
                        }
                    }
                }
            }

            items(filteredStreams, key = { it.id }) { stream ->
                val isResolving = uiState.resolvingStreamId == stream.id
                Surface(
                    color = MxSurface1,
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, if (isResolving) MxAmber else MxBorder),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp)
                        .clickable(enabled = uiState.resolvingStreamId == null) {
                            onPlayStream(stream, uiState.movieStreams)
                        }
                        .testTag("movie_stream_${stream.id}")
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.padding(12.dp)
                    ) {
                        Icon(Icons.Filled.HighQuality, contentDescription = null, tint = MxAmber)
                        Spacer(Modifier.width(12.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = stream.displayTitle,
                                color = MxTextPrimary,
                                style = MaterialTheme.typography.titleSmall,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = listOfNotNull(
                                    stream.providerName,
                                    stream.audioLabel,
                                    stream.sizeLabel
                                ).joinToString(" · "),
                                color = MxTextMuted,
                                style = MaterialTheme.typography.bodySmall,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        if (isResolving) {
                            CircularProgressIndicator(modifier = Modifier.size(22.dp), strokeWidth = 2.dp, color = MxAmber)
                        } else {
                            Icon(Icons.Filled.PlayArrow, contentDescription = "Stream", tint = MxCyan)
                        }
                    }
                }
            }
        }
    }
}
