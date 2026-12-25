package com.mxstudio.player.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Backspace
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.LockOpen
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mxstudio.player.data.SubtitleParser
import com.mxstudio.player.model.MediaItem
import com.mxstudio.player.model.MediaKind
import com.mxstudio.player.ui.MxUiState
import com.mxstudio.player.ui.components.MediaThumbnail
import com.mxstudio.player.ui.theme.MxAmber
import com.mxstudio.player.ui.theme.MxBorder
import com.mxstudio.player.ui.theme.MxCanvas
import com.mxstudio.player.ui.theme.MxCyan
import com.mxstudio.player.ui.theme.MxRose
import com.mxstudio.player.ui.theme.MxSurface1
import com.mxstudio.player.ui.theme.MxSurface2
import com.mxstudio.player.ui.theme.MxTextMuted
import com.mxstudio.player.ui.theme.MxTextPrimary
import com.mxstudio.player.ui.theme.MxTextSecondary
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun VaultScreen(
    uiState: MxUiState,
    onSubmitPin: (String) -> Unit,
    onLockVault: () -> Unit,
    onChangePin: (String, String) -> Boolean,
    onResetPin: () -> Unit,
    onPlayItem: (MediaItem) -> Unit,
    onMoveToVault: (Set<String>) -> Unit,
    onRestoreFromVault: (Set<String>) -> Unit,
    onDeleteItems: (Set<String>) -> Unit
) {
    var enteredPin by remember { mutableStateOf("") }
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var showResetConfirm by remember { mutableStateOf(false) }
    var showChangePinDialog by remember { mutableStateOf(false) }
    var showAddPicker by remember { mutableStateOf(false) }

    LaunchedEffect(uiState.vaultLockout.lockedUntilMs) {
        while (uiState.vaultLockout.lockedUntilMs > System.currentTimeMillis()) {
            nowMs = System.currentTimeMillis()
            delay(1000L)
        }
        nowMs = System.currentTimeMillis()
    }

    val lockedSecondsLeft = ((uiState.vaultLockout.lockedUntilMs - nowMs) / 1000L).coerceAtLeast(0L)

    if (!uiState.vaultUnlocked) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            modifier = Modifier
                .fillMaxSize()
                .background(MxCanvas)
                .padding(24.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(64.dp)
                    .clip(CircleShape)
                    .background(MxAmber.copy(alpha = 0.16f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(Icons.Filled.Shield, contentDescription = null, tint = MxAmber, modifier = Modifier.size(34.dp))
            }
            Spacer(Modifier.height(14.dp))
            Text("Private Security Vault", color = MxTextPrimary, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(4.dp))
            Text(
                text = if (uiState.isDefaultVaultPin) "Default PIN is 1234 — change it inside settings" else "Enter your 4-digit PIN to unlock private files",
                color = MxTextSecondary,
                style = MaterialTheme.typography.bodySmall
            )
            Spacer(Modifier.height(22.dp))

            // 4-dot PIN indicator
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                repeat(4) { idx ->
                    val filled = idx < enteredPin.length
                    Surface(
                        color = if (filled) MxAmber else MxSurface2,
                        shape = CircleShape,
                        border = BorderStroke(1.5.dp, if (filled) MxAmber else MxBorder),
                        modifier = Modifier.size(18.dp)
                    ) {}
                }
            }

            Spacer(Modifier.height(14.dp))
            if (lockedSecondsLeft > 0) {
                Text(
                    text = "Security Lockout: wait ${lockedSecondsLeft}s",
                    color = MxRose,
                    style = MaterialTheme.typography.labelLarge
                )
            } else if (!uiState.vaultError.isNullOrBlank()) {
                Text(uiState.vaultError, color = MxRose, style = MaterialTheme.typography.labelLarge)
            } else {
                Spacer(Modifier.height(20.dp))
            }

            Spacer(Modifier.height(18.dp))

            // Numeric Keypad
            val rows = listOf(
                listOf("1", "2", "3"),
                listOf("4", "5", "6"),
                listOf("7", "8", "9"),
                listOf("C", "0", "DEL")
            )
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                rows.forEach { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                        row.forEach { key ->
                            Surface(
                                color = MxSurface1,
                                shape = CircleShape,
                                border = BorderStroke(1.dp, MxBorder),
                                modifier = Modifier
                                    .size(70.dp)
                                    .clickable(enabled = lockedSecondsLeft == 0L) {
                                        when (key) {
                                            "C" -> enteredPin = ""
                                            "DEL" -> if (enteredPin.isNotEmpty()) enteredPin = enteredPin.dropLast(1)
                                            else -> {
                                                if (enteredPin.length < 4) {
                                                    val next = enteredPin + key
                                                    enteredPin = next
                                                    if (next.length == 4) {
                                                        onSubmitPin(next)
                                                        enteredPin = ""
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    .testTag("vault_key_$key")
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    if (key == "DEL") {
                                        Icon(Icons.AutoMirrored.Filled.Backspace, contentDescription = "Backspace", tint = MxTextSecondary)
                                    } else {
                                        Text(
                                            text = key,
                                            color = if (key == "C") MxAmber else MxTextPrimary,
                                            style = MaterialTheme.typography.titleLarge,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(18.dp))
            TextButton(onClick = { showResetConfirm = true }) {
                Text("Forgot PIN? Reset to 1234", color = MxTextMuted)
            }
        }
    } else {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(MxCanvas)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp)
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Private Vault", color = MxAmber, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text("${uiState.privateItems.size} hidden file(s)", color = MxTextMuted, style = MaterialTheme.typography.bodySmall)
                }
                IconButton(
                    onClick = { showAddPicker = true },
                    modifier = Modifier.testTag("vault_add_media_btn")
                ) {
                    Icon(Icons.Filled.Add, contentDescription = "Hide media from library", tint = MxCyan)
                }
                IconButton(
                    onClick = { showChangePinDialog = true },
                    modifier = Modifier.testTag("vault_change_pin_btn")
                ) {
                    Icon(Icons.Filled.Key, contentDescription = "Change PIN", tint = MxTextPrimary)
                }
                OutlinedButton(
                    onClick = onLockVault,
                    shape = CircleShape,
                    border = BorderStroke(1.dp, MxAmber.copy(alpha = 0.45f)),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    modifier = Modifier.testTag("vault_lock_now_btn")
                ) {
                    Icon(Icons.Filled.Lock, contentDescription = null, tint = MxAmber, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Lock", color = MxAmber)
                }
            }

            if (uiState.privateItems.isEmpty()) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(24.dp)) {
                        Icon(Icons.Filled.Lock, contentDescription = null, tint = MxTextMuted, modifier = Modifier.size(48.dp))
                        Spacer(Modifier.height(10.dp))
                        Text("Your Vault is empty", color = MxTextPrimary, style = MaterialTheme.typography.titleMedium)
                        Spacer(Modifier.height(4.dp))
                        Text(
                            "Tap + above or choose 'Move to Vault' on any video or track.",
                            color = MxTextMuted,
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                }
            } else {
                LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.fillMaxSize()
                ) {
                    items(uiState.privateItems, key = { it.id }) { item ->
                        Surface(
                            color = MxSurface1,
                            shape = RoundedCornerShape(14.dp),
                            border = BorderStroke(1.dp, MxBorder),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onPlayItem(item) }
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.padding(10.dp)
                            ) {
                                MediaThumbnail(
                                    drawableResName = item.drawableResName,
                                    imageUrl = item.thumbnailUrl,
                                    contentDescription = item.title,
                                    isAudio = item.kind == MediaKind.AUDIO,
                                    modifier = Modifier.size(width = 76.dp, height = 50.dp).clip(RoundedCornerShape(8.dp))
                                )
                                Spacer(Modifier.width(12.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(item.title, color = MxTextPrimary, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(
                                        "${item.codec} · ${SubtitleParser.formatDuration(item.durationSec)}",
                                        color = MxTextMuted,
                                        style = MaterialTheme.typography.bodySmall
                                    )
                                }
                                IconButton(onClick = { onRestoreFromVault(setOf(item.id)) }) {
                                    Icon(Icons.Filled.LockOpen, contentDescription = "Restore to library", tint = MxCyan)
                                }
                                IconButton(onClick = { onDeleteItems(setOf(item.id)) }) {
                                    Icon(Icons.Filled.Delete, contentDescription = "Delete", tint = MxRose)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showResetConfirm) {
        AlertDialog(
            onDismissRequest = { showResetConfirm = false },
            containerColor = MxSurface1,
            title = { Text("Reset Vault PIN?", color = MxTextPrimary) },
            text = { Text("This restores the Vault PIN to default 1234 and clears any active lockout.", color = MxTextSecondary) },
            confirmButton = {
                Button(
                    onClick = {
                        onResetPin()
                        showResetConfirm = false
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MxAmber, contentColor = MxCanvas)
                ) { Text("Reset to 1234") }
            },
            dismissButton = {
                TextButton(onClick = { showResetConfirm = false }) { Text("Cancel", color = MxTextSecondary) }
            }
        )
    }

    if (showChangePinDialog) {
        var curPin by remember { mutableStateOf("") }
        var newPin by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showChangePinDialog = false },
            containerColor = MxSurface1,
            title = { Text("Change 4-Digit Vault PIN", color = MxTextPrimary) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = curPin,
                        onValueChange = { if (it.length <= 4 && it.all(Char::isDigit)) curPin = it },
                        label = { Text("Current PIN") },
                        visualTransformation = PasswordVisualTransformation(),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = newPin,
                        onValueChange = { if (it.length <= 4 && it.all(Char::isDigit)) newPin = it },
                        label = { Text("New 4-Digit PIN") },
                        visualTransformation = PasswordVisualTransformation(),
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        if (onChangePin(curPin, newPin)) showChangePinDialog = false
                    },
                    enabled = curPin.length == 4 && newPin.length == 4,
                    colors = ButtonDefaults.buttonColors(containerColor = MxAmber, contentColor = MxCanvas)
                ) { Text("Save PIN") }
            },
            dismissButton = {
                TextButton(onClick = { showChangePinDialog = false }) { Text("Cancel", color = MxTextSecondary) }
            }
        )
    }

    if (showAddPicker) {
        ModalBottomSheet(
            onDismissRequest = { showAddPicker = false },
            containerColor = MxSurface1
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 10.dp)
            ) {
                Text("Move Library Item to Vault", color = MxTextPrimary, style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(10.dp))
                LazyColumn(
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.height(340.dp)
                ) {
                    items(uiState.publicItems, key = { it.id }) { pub ->
                        Surface(
                            color = MxSurface2,
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    onMoveToVault(setOf(pub.id))
                                    showAddPicker = false
                                }
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.padding(10.dp)
                            ) {
                                Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = MxAmber)
                                Spacer(Modifier.width(10.dp))
                                Text(pub.title, color = MxTextPrimary, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(pub.folder, color = MxTextMuted, style = MaterialTheme.typography.labelSmall)
                            }
                        }
                    }
                }
            }
        }
    }
}
