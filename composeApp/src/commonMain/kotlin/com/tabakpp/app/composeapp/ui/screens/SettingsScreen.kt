package com.tabakpp.app.composeapp.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.tabakpp.app.composeapp.theme.*
import com.tabakpp.app.composeapp.ui.rememberClipboardCopier
import com.tabakpp.app.composeapp.ui.rememberExportFileSaver
import com.tabakpp.app.composeapp.ui.components.AvatarIdentityBadge
import com.tabakpp.app.composeapp.ui.components.ConfirmModal
import com.tabakpp.app.composeapp.ui.components.TabakChoiceChip
import com.tabakpp.app.composeapp.ui.components.TrackerForm
import com.tabakpp.app.data.InputSanitizer
import com.tabakpp.app.data.TrackerConfig
import com.tabakpp.app.data.TrackerType
import com.tabakpp.app.data.UserProfile
import com.tabakpp.app.data.WidgetSize
import com.tabakpp.app.viewmodels.RegistryViewModel
import com.tabakpp.app.viewmodels.AuthViewModel
import com.tabakpp.app.domain.ExportState
import com.tabakpp.app.domain.SmokingCalculator
import com.tabakpp.app.domain.ExportFormat
import kotlinx.coroutines.delay
import org.koin.compose.koinInject

/**
 * Platinum-Quality Control Panel.
 * Synchronized with the premium industrial aesthetic.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    viewModel: RegistryViewModel,
    innerPadding: PaddingValues = PaddingValues(0.dp)
) {
    val profile by viewModel.userProfile.collectAsStateWithLifecycle()
    // Stored in meta/profile, not on the profile document.
    val avatar by viewModel.avatar.collectAsStateWithLifecycle()
    val configs by viewModel.configs.collectAsStateWithLifecycle()
    val exportState by viewModel.exportState.collectAsStateWithLifecycle()
    val authViewModel = koinInject<AuthViewModel>()
    
    val accentColor = LocalAccentColor.current

    var configToEditId by rememberSaveable { mutableStateOf<String?>(null) }
    var configToDeleteId by rememberSaveable { mutableStateOf<String?>(null) }
    val configToEdit = configs.firstOrNull { it.id == configToEditId }
    val configToDelete = configs.firstOrNull { it.id == configToDeleteId }
    var showAddTrackerSheet by rememberSaveable { mutableStateOf(false) }
    var savingTracker by remember { mutableStateOf(false) }
    var showLogoutConfirm by rememberSaveable { mutableStateOf(false) }
    var showDeleteAccount by rememberSaveable { mutableStateOf(false) }
    var showPrivacyNotice by rememberSaveable { mutableStateOf(false) }
    // Never rememberSaveable credentials — Survives process death into SavedState.
    var deletePassword by remember { mutableStateOf("") }
    var isDeletingAccount by remember { mutableStateOf(false) }
    val authLoading by authViewModel.loading.collectAsStateWithLifecycle()
    val authError by authViewModel.error.collectAsStateWithLifecycle()
    val authUser by authViewModel.authState.collectAsStateWithLifecycle()
    val canPasswordDelete = authUser?.hasPasswordProvider == true
    val canGoogleDelete = authUser?.hasGoogleProvider == true

    Box(
        modifier = Modifier
            .fillMaxSize()
            .padding(top = innerPadding.calculateTopPadding())
    ) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(
                start = 16.dp,
                end = 16.dp,
                top = 24.dp,
                bottom = innerPadding.calculateBottomPadding()
            ),
            verticalArrangement = Arrangement.spacedBy(32.dp)
        ) {
            // 1. Identity
            item {
                Column {
                    SettingsHeader("profile")
                    IdentitySection(
                        profile = profile,
                        // Fall back to a photo not yet migrated off the profile document.
                        avatar = avatar ?: profile?.avatar,
                        email = authUser?.email,
                        onUpdateName = { raw ->
                            val name = InputSanitizer.displayName(raw)
                            viewModel.updateDisplayName(name)
                            viewModel.updateProfile { p -> p.copy(name = name) }
                        },
                        onUpdateAvatar = { dataUrl ->
                            viewModel.updateAvatar(dataUrl)
                        },
                        accentColor = accentColor
                    )
                }
            }

            // 2. Visual Interface
            item {
                Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    SettingsHeader("appearance")
                    
                    SettingsGroupCard {
                        Column(modifier = Modifier.padding(20.dp)) {
                            Text("ACCENT", style = TabakTypography.labelSmall.copy(letterSpacing = 1.sp, fontWeight = FontWeight.Black), color = TextPrimary)
                            Spacer(modifier = Modifier.height(16.dp))
                            AccentPalette(
                                // Must match UserProfile.accent's default, or the
                                // palette highlights the wrong swatch for the moment
                                // before the profile snapshot lands.
                                selectedColor = profile?.accent ?: "#FF5F5F",
                                onColorSelected = { viewModel.updateProfile { p -> p.copy(accent = it) } }
                            )
                        }
                    }

                    SettingsGroupCard {
                        Column(modifier = Modifier.padding(20.dp)) {
                            Text("CARD DENSITY", style = TabakTypography.labelSmall.copy(letterSpacing = 1.sp, fontWeight = FontWeight.Black), color = TextPrimary)
                            Spacer(modifier = Modifier.height(16.dp))
                            WidgetSizeSelector(
                                selectedSize = profile?.widgetSize ?: WidgetSize.MEDIUM,
                                accentColor = accentColor,
                                onSizeSelected = { viewModel.updateProfile { p -> p.copy(widgetSize = it) } }
                            )
                        }
                    }
                }
            }

            // 3. Habit Configuration
            item {
                Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    SettingsHeader("trackers")
                    SettingsGroupCard {
                        Column {
                            configs.forEachIndexed { index, config ->
                                TrackerSettingsItem(
                                    config = config,
                                    onEdit = {
                                        // Reset the save latch — a previous
                                        // save closes its sheet immediately, so
                                        // without this the next edit sheet's
                                        // SAVE button stays disabled forever.
                                        savingTracker = false
                                        configToEditId = config.id
                                    },
                                    onDelete = { configToDeleteId = config.id },
                                    onMoveUp = { viewModel.reorderTracker(index, true) },
                                    onMoveDown = { viewModel.reorderTracker(index, false) },
                                    canMoveUp = index > 0,
                                    canMoveDown = index < configs.lastIndex
                                )
                                if (index < configs.size - 1) {
                                    HorizontalDivider(modifier = Modifier.padding(horizontal = 20.dp), color = Color.White.copy(alpha = 0.03f), thickness = 0.5.dp)
                                }
                            }
                        }
                    }
                    
                    val atTrackerCap = configs.size >= 8
                    Surface(
                        onClick = {
                            if (!atTrackerCap) {
                                savingTracker = false // reset latch — see onEdit above
                                showAddTrackerSheet = true
                            }
                        },
                        enabled = !atTrackerCap,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(52.dp)
                            .tabakPressScale(),
                        color = if (atTrackerCap) Color.White.copy(alpha = 0.06f) else accentColor,
                        shape = MaterialTheme.shapes.small
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(
                                    Icons.Default.Add,
                                    contentDescription = null,
                                    modifier = Modifier.size(18.dp),
                                    tint = if (atTrackerCap) TextMuted else Color.Black
                                )
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    if (atTrackerCap) "MAX 8 TRACKERS REACHED" else "ADD NEW TRACKER",
                                    style = TabakTypography.labelSmall.copy(
                                        color = if (atTrackerCap) TextMuted else Color.Black,
                                        fontWeight = FontWeight.Black,
                                        letterSpacing = 1.sp
                                    )
                                )
                            }
                        }
                    }
                }
            }

            // 4. Night Owl Mode
            item {
                Column {
                    SettingsHeader("tracking day")
                    DayStartSettings(
                        hour = profile?.dayStartHour ?: 6,
                        onHourChange = { viewModel.updateProfile { p -> p.copy(dayStartHour = it) } },
                        accentColor = accentColor
                    )
                }
            }

            // 5. Economics (web Settings parity)
            item {
                Column {
                    SettingsHeader("cost settings")
                    EconomicsSettings(
                        profile = profile,
                        accentColor = accentColor,
                        onSave = { purchaseType, unitPrice, unitsPerPack, pouchPrice, estimatedYield ->
                            viewModel.updateProfile { p ->
                                p.copy(
                                    purchaseType = purchaseType,
                                    unitPrice = unitPrice,
                                    unitsPerPack = unitsPerPack,
                                    pouchPrice = pouchPrice,
                                    estimatedYield = estimatedYield
                                )
                            }
                        }
                    )
                }
            }

            // 6. Privacy
            item {
                Surface(
                    onClick = { showPrivacyNotice = true },
                    modifier = Modifier.fillMaxWidth().height(52.dp),
                    color = Color.White.copy(alpha = 0.04f),
                    shape = MaterialTheme.shapes.small,
                    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.05f))
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Text(
                            "PRIVACY AND DATA HANDLING",
                            style = TabakTypography.labelSmall.copy(
                                color = TextMuted,
                                fontWeight = FontWeight.Black,
                                letterSpacing = 1.sp
                            )
                        )
                    }
                }
            }

            // 7. Export (web Settings parity)
            item {
                ExportDataSection(
                    exportState = exportState,
                    onExport = { format -> viewModel.exportData(format) },
                    onClear = { viewModel.clearExportState() },
                    onSaveError = { message -> viewModel.setExportError(message) },
                    accentColor = accentColor
                )
            }

            // 8. Sign Out / Delete
            item {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Spacer(modifier = Modifier.height(16.dp))
                    Surface(
                        onClick = { showLogoutConfirm = true },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(56.dp)
                            .tabakPressScale(),
                        color = Color.White.copy(alpha = 0.04f),
                        shape = MaterialTheme.shapes.small,
                        border = BorderStroke(1.dp, Color.White.copy(alpha = 0.05f))
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null, modifier = Modifier.size(20.dp), tint = ErrorColor)
                                Spacer(modifier = Modifier.width(12.dp))
                                Text("SIGN OUT", style = TabakTypography.labelSmall.copy(color = ErrorColor, fontWeight = FontWeight.Black, letterSpacing = 1.sp))
                            }
                        }
                    }
                    Surface(
                        onClick = {
                            deletePassword = ""
                            authViewModel.clearError()
                            showDeleteAccount = true
                        },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(56.dp)
                            .tabakPressScale(),
                        color = ErrorColor.copy(alpha = 0.08f),
                        shape = MaterialTheme.shapes.small,
                        border = BorderStroke(1.dp, ErrorColor.copy(alpha = 0.25f))
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Default.Delete, contentDescription = null, modifier = Modifier.size(20.dp), tint = ErrorColor)
                                Spacer(modifier = Modifier.width(12.dp))
                                Text("DELETE ACCOUNT", style = TabakTypography.labelSmall.copy(color = ErrorColor, fontWeight = FontWeight.Black, letterSpacing = 1.sp))
                            }
                        }
                    }
                }
            }
        }
    }

    if (showPrivacyNotice) {
        AlertDialog(
            onDismissRequest = { showPrivacyNotice = false },
            title = { Text("Privacy and data handling") },
            text = {
                Text(
                    "Your account, tracker history, financial estimates, profile settings, and optional avatar are stored in Firebase for synchronization. The app does not sell tracker data. Delete Account removes Firestore data and then the sign-in account; a partial failure is reported so deletion can be retried."
                )
            },
            confirmButton = {
                TextButton(onClick = { showPrivacyNotice = false }) {
                    Text("Close")
                }
            }
        )
    }

    configToDelete?.let { config ->
        ConfirmModal(
            title = "Delete tracker?",
            message = "\"${config.name}\" will be removed from your dashboard. Closed-day history is kept; any open counts for it today are removed.",
            confirmLabel = "Delete",
            tintColor = ErrorColor,
            onConfirm = {
                viewModel.deleteTracker(config.id)
                configToDeleteId = null
            },
            onDismiss = { configToDeleteId = null }
        )
    }

    if (showLogoutConfirm) {
        ConfirmModal(
            title = "Sign out?",
            message = "Are you sure you want to sign out? You will need to log in again to access your data.",
            confirmLabel = "Sign out",
            tintColor = ErrorColor,
            onConfirm = {
                showLogoutConfirm = false
                authViewModel.signOut()
            },
            onDismiss = { showLogoutConfirm = false }
        )
    }

    if (showDeleteAccount) {
        com.tabakpp.app.composeapp.ui.components.ModalFrame(
            onDismissRequest = {
                if (!isDeletingAccount) {
                    showDeleteAccount = false
                    deletePassword = ""
                    authViewModel.clearError()
                }
            }
        ) {
            Column(modifier = Modifier.padding(32.dp)) {
                Text(
                    "DELETE ACCOUNT?",
                    style = TabakTypography.headlineMedium.copy(fontSize = 20.sp, fontWeight = FontWeight.Black, letterSpacing = 1.sp),
                    color = TextPrimary
                )
                Spacer(modifier = Modifier.height(12.dp))
                Text(
                    when {
                        !canPasswordDelete && !canGoogleDelete ->
                            "This account has no password or Google sign-in linked. Sign in with a supported method, then retry deletion."
                        canPasswordDelete && canGoogleDelete ->
                            "This permanently deletes your trackers, history, and login. Confirm with password or Google."
                        canGoogleDelete ->
                            "This permanently deletes your trackers, history, and login. Confirm with Google to continue."
                        else ->
                            "This permanently deletes your trackers, history, and login. Enter your password to confirm."
                    },
                    style = TabakTypography.bodyMedium,
                    color = TextMuted,
                    lineHeight = 22.sp
                )
                if (!canPasswordDelete && !canGoogleDelete) {
                    Spacer(modifier = Modifier.height(24.dp))
                    TextButton(
                        onClick = {
                            showDeleteAccount = false
                            authViewModel.clearError()
                        },
                        modifier = Modifier.fillMaxWidth().height(56.dp)
                    ) {
                        Text("CLOSE", style = TabakTypography.labelMedium.copy(fontWeight = FontWeight.Black), color = TextDisabled)
                    }
                } else {
                if (canPasswordDelete) {
                    Spacer(modifier = Modifier.height(20.dp))
                    Text(
                        "PASSWORD",
                        style = TabakTypography.labelSmall.copy(fontWeight = FontWeight.Black, letterSpacing = 1.sp),
                        color = TextMuted
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    BasicTextField(
                        value = deletePassword,
                        onValueChange = { deletePassword = it },
                        singleLine = true,
                        enabled = !isDeletingAccount,
                        textStyle = TabakTypography.bodyMedium.copy(color = TextPrimary),
                        cursorBrush = SolidColor(accentColor),
                        visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(),
                        modifier = Modifier
                            .fillMaxWidth()
                            .semantics { contentDescription = "Password" }
                            .background(Color.White.copy(alpha = 0.04f), RoundedCornerShape(12.dp))
                            .border(1.dp, Color.White.copy(alpha = 0.08f), RoundedCornerShape(12.dp))
                            .padding(14.dp)
                    )
                }
                authError?.let {
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(it, style = TabakTypography.labelSmall, color = ErrorColor)
                }
                Spacer(modifier = Modifier.height(24.dp))
                if (canPasswordDelete) {
                    Button(
                        onClick = {
                            if (deletePassword.isBlank() || isDeletingAccount) return@Button
                            isDeletingAccount = true
                            authViewModel.deleteAccount(deletePassword) { result ->
                                isDeletingAccount = false
                                if (result.isSuccess) {
                                    showDeleteAccount = false
                                    deletePassword = ""
                                }
                            }
                        },
                        enabled = !isDeletingAccount && deletePassword.isNotBlank(),
                        modifier = Modifier.fillMaxWidth().height(56.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = ErrorColor.copy(alpha = 0.12f),
                            contentColor = ErrorColor
                        ),
                        shape = RoundedCornerShape(16.dp)
                    ) {
                        if (isDeletingAccount || authLoading) {
                            CircularProgressIndicator(modifier = Modifier.size(20.dp), color = ErrorColor, strokeWidth = 2.dp)
                        } else {
                            Text("DELETE FOREVER", style = TabakTypography.labelMedium.copy(fontWeight = FontWeight.Black))
                        }
                    }
                }
                if (canGoogleDelete) {
                    if (canPasswordDelete) Spacer(modifier = Modifier.height(12.dp))
                    Button(
                        onClick = {
                            if (isDeletingAccount) return@Button
                            isDeletingAccount = true
                            authViewModel.deleteAccount(null) { result ->
                                isDeletingAccount = false
                                if (result.isSuccess) {
                                    showDeleteAccount = false
                                    deletePassword = ""
                                }
                            }
                        },
                        enabled = !isDeletingAccount,
                        modifier = Modifier.fillMaxWidth().height(56.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = ErrorColor.copy(alpha = 0.12f),
                            contentColor = ErrorColor
                        ),
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, ErrorColor.copy(alpha = 0.35f))
                    ) {
                        if (isDeletingAccount || authLoading) {
                            CircularProgressIndicator(modifier = Modifier.size(20.dp), color = ErrorColor, strokeWidth = 2.dp)
                        } else {
                            Text(
                                if (canPasswordDelete) "CONFIRM WITH GOOGLE" else "DELETE WITH GOOGLE",
                                style = TabakTypography.labelMedium.copy(fontWeight = FontWeight.Black)
                            )
                        }
                    }
                }
                TextButton(
                    onClick = {
                        if (!isDeletingAccount) {
                            showDeleteAccount = false
                            deletePassword = ""
                            authViewModel.clearError()
                        }
                    },
                    enabled = !isDeletingAccount,
                    modifier = Modifier.fillMaxWidth().height(56.dp)
                ) {
                    Text("CANCEL", style = TabakTypography.labelMedium.copy(fontWeight = FontWeight.Black), color = TextDisabled)
                }
                } // supported providers
            }
        }
    }

    if (configToEdit != null) {
        ModalBottomSheet(
            onDismissRequest = { if (!savingTracker) configToEditId = null },
            containerColor = Color(0xFF0F0F12)
        ) {
            TrackerForm(
                initialConfig = configToEdit,
                accentColor = accentColor,
                onSave = { 
                    savingTracker = true
                    viewModel.updateTracker(it)
                    configToEditId = null
                },
                onDismiss = { configToEditId = null },
                saving = savingTracker
            )
        }
    }

    if (showAddTrackerSheet) {
        ModalBottomSheet(
            onDismissRequest = { if (!savingTracker) showAddTrackerSheet = false },
            containerColor = Color(0xFF0F0F12)
        ) {
            TrackerForm(
                accentColor = accentColor,
                onSave = { config ->
                    savingTracker = true
                    // An up-front rejection (8-tracker cap) keeps the sheet open (F-09).
                    if (viewModel.addTracker(config)) showAddTrackerSheet = false
                    savingTracker = false
                },
                onDismiss = { if (!savingTracker) showAddTrackerSheet = false },
                saving = savingTracker
            )
        }
    }
}

@Composable
fun SettingsHeader(title: String) {
    Text(
        text = title.uppercase(),
        style = TabakTypography.labelSmall.copy(color = TextMuted, letterSpacing = 2.sp, fontWeight = FontWeight.Black),
        modifier = Modifier.padding(start = 4.dp, bottom = 12.dp)
    )
}

@Composable
fun SettingsGroupCard(content: @Composable () -> Unit) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .tabakCardShadow(RoundedCornerShape(20.dp))
            .insetHighlight(),
        shape = RoundedCornerShape(20.dp),
        color = SurfaceBase,
        border = BorderStroke(0.5.dp, Color.White.copy(alpha = 0.05f)),
        content = content
    )
}

@Composable
fun IdentitySection(
    profile: UserProfile?,
    avatar: String?,
    email: String?,
    onUpdateName: (String) -> Unit,
    onUpdateAvatar: (String?) -> Unit,
    accentColor: Color
) {
    SettingsGroupCard {
        Row(
            modifier = Modifier.padding(20.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            AvatarIdentityBadge(
                avatarDataUrl = avatar,
                accentColor = accentColor,
                onAvatarChanged = onUpdateAvatar
            )
            
            Spacer(modifier = Modifier.width(24.dp))
            
            var name by remember(profile?.name) { mutableStateOf(profile?.name ?: "") }
            
            Column(modifier = Modifier.weight(1f)) {
                BasicTextField(
                    value = name,
                    onValueChange = { name = it.take(100) },
                    textStyle = TabakTypography.headlineMedium.copy(fontSize = 20.sp, fontWeight = FontWeight.Black),
                    modifier = Modifier
                        .fillMaxWidth()
                        .semantics { contentDescription = "Display name" },
                    cursorBrush = SolidColor(TextPrimary),
                    singleLine = true
                )
                Text(
                    text = email ?: "Signed in",
                    style = TabakTypography.labelSmall.copy(letterSpacing = 0.5.sp),
                    color = TextMuted,
                    maxLines = 1
                )
                
                // Debounced: one Firestore write after typing pauses, not per keystroke
                LaunchedEffect(name) {
                    if (name.isNotBlank() && name != profile?.name) {
                        delay(600)
                        onUpdateName(name)
                    }
                }
            }
        }
    }
}

@Composable
fun TrackerSettingsItem(
    config: TrackerConfig,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onMoveUp: () -> Unit,
    onMoveDown: () -> Unit,
    canMoveUp: Boolean,
    canMoveDown: Boolean
) {
    val typeLabel = when(config.type) {
        TrackerType.CIGARETTE -> "Cigarette"
        TrackerType.RYO_ROLL -> "RYO"
        TrackerType.JOINT_KING -> "Cigarette" // legacy; no longer offered
        TrackerType.SIMPLE -> "Custom"
    }

    // On a 360dp phone the row is 328dp wide. Four actions in one line used
    // 216dp (48dp targets + 8dp gaps) and 40dp of padding, leaving the name
    // ~72dp, so "CIGARETTES" broke mid-word. Reorder now stacks on the left
    // (web parity: SettingsScreen.jsx ProtocolListItem), the 48dp targets
    // carry their own inset instead of extra padding, and the name is one line
    // with an ellipsis. The name gets ~164dp.
    Row(
        modifier = Modifier.padding(start = 8.dp, end = 12.dp, top = 8.dp, bottom = 8.dp).fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Column {
            IconButton(onClick = onMoveUp, enabled = canMoveUp, modifier = Modifier.size(48.dp)) { Icon(Icons.Default.KeyboardArrowUp, contentDescription = "Move ${config.name} up", modifier = Modifier.size(18.dp), tint = if (canMoveUp) TextMuted else TextDisabled) }
            IconButton(onClick = onMoveDown, enabled = canMoveDown, modifier = Modifier.size(48.dp)) { Icon(Icons.Default.KeyboardArrowDown, contentDescription = "Move ${config.name} down", modifier = Modifier.size(18.dp), tint = if (canMoveDown) TextMuted else TextDisabled) }
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                config.name.uppercase(),
                style = TabakTypography.bodyLarge.copy(fontWeight = FontWeight.Black, letterSpacing = 0.5.sp),
                color = TextPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(
                "${config.limit} / day · $typeLabel",
                style = TabakTypography.labelSmall,
                color = TextMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onEdit, modifier = Modifier.size(48.dp)) { Icon(Icons.Default.Edit, contentDescription = "Edit ${config.name}", modifier = Modifier.size(18.dp), tint = TextMuted) }
            IconButton(onClick = onDelete, modifier = Modifier.size(48.dp)) { Icon(Icons.Default.Delete, contentDescription = "Delete ${config.name}", modifier = Modifier.size(18.dp), tint = ErrorColor) }
        }
    }
}

@Composable
fun WidgetSizeSelector(
    selectedSize: WidgetSize,
    accentColor: Color,
    onSizeSelected: (WidgetSize) -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        WidgetSize.entries.forEach { size ->
            val isSelected = size == selectedSize
            Surface(
                onClick = { onSizeSelected(size) },
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .semantics {
                        role = Role.RadioButton
                        selected = isSelected
                    }
                    .tabakPressScale(),
                color = if (isSelected) accentColor.copy(alpha = 0.15f) else Color.White.copy(alpha = 0.04f),
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, if (isSelected) accentColor else Color.White.copy(alpha = 0.05f))
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Text(
                        text = when (size) {
                            WidgetSize.SMALL -> "Compact"
                            WidgetSize.MEDIUM -> "Comfortable"
                            WidgetSize.LARGE -> "Spacious"
                        },
                        style = TabakTypography.labelMedium.copy(fontWeight = if(isSelected) FontWeight.Black else FontWeight.Bold),
                        color = if (isSelected) accentColor else TextMuted
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AccentPalette(
    selectedColor: String,
    onColorSelected: (String) -> Unit
) {
    val colors = listOf(
        "Signal red" to "#FF5F5F", "Industrial amber" to "#F59E0B",
        "Warning yellow" to "#FACC15", "Emerald" to "#10B981",
        "Teal" to "#14B8A6", "Electric cyan" to "#00D1FF",
        "Cobalt" to "#3B82F6", "Violet" to "#8B5CF6",
        "Magenta" to "#EC4899", "Zinc" to "#E4E4E7"
    )
    
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        colors.forEach { (name, hex) ->
            val color = Color(hex.removePrefix("#").toLong(16) or 0xFF000000)
            val isSelected = selectedColor.uppercase() == hex.uppercase()
            
            Box(
                modifier = Modifier
                    .size(48.dp)
                    .padding(5.dp)
                    // shadow must precede clip/background: Modifier order is
                    // outside-in, so a trailing shadow() creates its layer after
                    // the swatch has already been drawn, which blanks the
                    // selected circle instead of casting a shadow behind it.
                    .shadow(if (isSelected) 12.dp else 0.dp, CircleShape, spotColor = color)
                    .clip(CircleShape)
                    .background(color)
                    .border(width = if (isSelected) 2.dp else 0.dp, color = Color.White, shape = CircleShape)
                    .tabakPressScale()
                    .semantics {
                        role = Role.RadioButton
                        selected = isSelected
                        contentDescription = "$name accent"
                    }
                    .clickable { onColorSelected(hex) }
            )
        }
    }
}

@Composable
fun EconomicsSettings(
    profile: UserProfile?,
    accentColor: Color,
    onSave: (
        purchaseType: String,
        unitPrice: Double,
        unitsPerPack: Int,
        pouchPrice: Double,
        estimatedYield: Int
    ) -> Unit
) {
    val initialMode = if (profile?.purchaseType == "POUCH") "POUCH" else "PACK"
    var ecoMode by rememberSaveable(profile?.purchaseType) { mutableStateOf(initialMode) }
    // Derive from the persisted quantity, not a hardcoded 20 — otherwise a user
    // who buys 25s watched their pack price change back on the next load even
    // though unitPrice was correct.
    var packPrice by rememberSaveable(profile?.unitPrice, profile?.purchaseType, profile?.unitsPerPack) {
        mutableStateOf(
            if (profile?.purchaseType == "PACK" && (profile.unitPrice) > 0) {
                twoDecimals(profile.unitPrice * profile.unitsPerPack.coerceAtLeast(1).toDouble())
            } else "8.00"
        )
    }
    var packQty by rememberSaveable(profile?.unitsPerPack) {
        mutableStateOf((profile?.unitsPerPack ?: 20).coerceAtLeast(1).toString())
    }
    // A POUCH account's saved price - including a deliberate 0 - is
    // authoritative; `takeIf { it > 0 }` turned a saved 0 back into 6.50 on
    // every load and the next save persisted it (F-10, web parity).
    var pouchPrice by rememberSaveable(profile?.pouchPrice, profile?.purchaseType) {
        mutableStateOf(pouchPriceText(profile?.purchaseType, profile?.pouchPrice))
    }
    var estimatedYield by rememberSaveable(profile?.estimatedYield) {
        mutableStateOf(
            profile?.estimatedYield?.takeIf { it > 0 }?.toString() ?: "60"
        )
    }

    val costSettings = remember(ecoMode, packPrice, packQty, pouchPrice, estimatedYield) {
        costSettingsFromInput(ecoMode, packPrice, packQty, pouchPrice, estimatedYield)
    }
    val unitCost = costSettings.unitPrice

    SettingsGroupCard {
        Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color.Black.copy(alpha = 0.45f), RoundedCornerShape(999.dp))
                    .border(1.dp, Color.White.copy(alpha = 0.05f), RoundedCornerShape(999.dp))
                    .padding(4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                listOf("PACK" to "RETAIL", "POUCH" to "LOOSE").forEach { (mode, label) ->
                    val selected = ecoMode == mode
                    Surface(
                        onClick = { ecoMode = mode },
                        modifier = Modifier.weight(1f).height(40.dp),
                        color = if (selected) Color.White else Color.Transparent,
                        shape = RoundedCornerShape(999.dp)
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(
                                label,
                                style = TabakTypography.labelSmall.copy(
                                    fontWeight = FontWeight.Black,
                                    letterSpacing = 1.sp,
                                    color = if (selected) Color.Black else TextMuted
                                )
                            )
                        }
                    }
                }
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        if (ecoMode == "PACK") "PACK PRICE (€)" else "BEUTEL PRICE (€)",
                        style = TabakTypography.labelSmall.copy(letterSpacing = 1.sp, fontWeight = FontWeight.Black),
                        color = TextMuted
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    BasicTextField(
                        value = if (ecoMode == "PACK") packPrice else pouchPrice,
                        onValueChange = { v ->
                            if (ecoMode == "PACK") packPrice = InputSanitizer.decimalInput(v)
                            else pouchPrice = InputSanitizer.decimalInput(v)
                        },
                        singleLine = true,
                        textStyle = TabakTypography.bodyMedium.copy(color = TextPrimary),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        modifier = Modifier
                            .fillMaxWidth()
                            .semantics {
                                contentDescription = if (ecoMode == "PACK") "Pack price" else "Pouch price"
                            }
                            .background(Color.White.copy(alpha = 0.04f), RoundedCornerShape(12.dp))
                            .border(1.dp, Color.White.copy(alpha = 0.08f), RoundedCornerShape(12.dp))
                            .padding(14.dp)
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        if (ecoMode == "PACK") "UNITS / PACK" else "EST. YIELD",
                        style = TabakTypography.labelSmall.copy(letterSpacing = 1.sp, fontWeight = FontWeight.Black),
                        color = TextMuted
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    BasicTextField(
                        value = if (ecoMode == "PACK") packQty else estimatedYield,
                        onValueChange = { v ->
                            if (ecoMode == "PACK") packQty = v.filter { it.isDigit() }
                            else estimatedYield = v.filter { it.isDigit() }
                        },
                        singleLine = true,
                        textStyle = TabakTypography.bodyMedium.copy(color = TextPrimary),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier
                            .fillMaxWidth()
                            .semantics {
                                contentDescription = if (ecoMode == "PACK") "Units per pack" else "Estimated yield"
                            }
                            .background(Color.White.copy(alpha = 0.04f), RoundedCornerShape(12.dp))
                            .border(1.dp, Color.White.copy(alpha = 0.08f), RoundedCornerShape(12.dp))
                            .padding(14.dp)
                    )
                }
            }

            HorizontalDivider(color = Color.White.copy(alpha = 0.05f), thickness = 0.5.dp)

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("UNIT COST", style = TabakTypography.labelSmall.copy(letterSpacing = 1.sp, fontWeight = FontWeight.Black), color = TextMuted)
                Text(
                    "€${twoDecimals(unitCost)}",
                    style = TabakTypography.headlineMedium.copy(fontSize = 22.sp, fontWeight = FontWeight.Black),
                    color = TextPrimary
                )
            }

            Surface(
                onClick = {
                    val s = costSettings
                    onSave(s.purchaseType, s.unitPrice, s.unitsPerPack, s.pouchPrice, s.estimatedYield)
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .tabakPressScale(),
                color = accentColor.copy(alpha = 0.15f),
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, accentColor.copy(alpha = 0.35f))
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Text(
                        "SAVE COST SETTINGS",
                        style = TabakTypography.labelSmall.copy(fontWeight = FontWeight.Black, letterSpacing = 1.sp, color = accentColor)
                    )
                }
            }
        }
    }
}

/** Cost settings exactly as they will be saved (and previewed). */
internal data class CostSettings(
    val purchaseType: String,
    val unitPrice: Double,
    val unitsPerPack: Int,
    val pouchPrice: Double,
    val estimatedYield: Int,
)

/**
 * Parse the economics editor's text fields into values `validSettingsShape`
 * in firestore.rules accepts: unitPrice 0..1000, unitsPerPack 1..1000,
 * pouchPrice 0..10000, estimatedYield 1..10000. Out-of-range input is
 * clamped (as the pack quantity always was) instead of being sent and
 * rejected with a generic save error (audit 2026-11-16 TABAK-009).
 */
internal fun costSettingsFromInput(
    mode: String,
    packPrice: String,
    packQty: String,
    pouchPrice: String,
    estimatedYield: String,
): CostSettings {
    fun price(text: String, max: Double) = (InputSanitizer.parseDecimal(text) ?: 0.0).coerceIn(0.0, max)
    return if (mode == "PACK") {
        val qty = (packQty.toIntOrNull() ?: 1).coerceIn(1, 1000)
        val unit = (price(packPrice, 1_000_000.0) / qty).coerceAtMost(1000.0)
        CostSettings("PACK", unit, qty, 0.0, 0)
    } else {
        val bp = price(pouchPrice, 10_000.0)
        val by = (estimatedYield.toIntOrNull() ?: 1).coerceIn(1, 10_000)
        // Carry the pack quantity through untouched — switching to POUCH must
        // not discard it, matching the web path which simply omits
        // unitsPerPack from a POUCH save.
        val keepQty = (packQty.toIntOrNull() ?: 20).coerceIn(1, 1000)
        CostSettings("POUCH", (bp / by).coerceAtMost(1000.0), keepQty, bp, by)
    }
}

/**
 * Pouch price shown in the economics editor (F-10). A POUCH account's saved
 * price - including a deliberate 0 - is authoritative; "6.50" is only a
 * suggestion for an account that never saved POUCH economics (a PACK save
 * writes pouchPrice 0, which means "not configured", not a price).
 */
internal fun pouchPriceText(purchaseType: String?, pouchPrice: Double?): String =
    if (purchaseType == "POUCH" && pouchPrice != null && pouchPrice.isFinite()) twoDecimals(pouchPrice.coerceAtLeast(0.0))
    else "6.50"

/**
 * Format a money amount with two decimals, rounding halves up (0.325 → "0.33").
 * `kotlin.math.round` rounds exact halves to even, so 0.325 * 100 == 32.5 showed
 * "0.32"; [SmokingCalculator.roundMoney] is the app's half-up money rounding.
 */
internal fun twoDecimals(value: Double): String {
    val cents = kotlin.math.round(SmokingCalculator.roundMoney(value) * 100.0).toLong()
    val neg = cents < 0
    val abs = kotlin.math.abs(cents)
    val whole = abs / 100
    val frac = (abs % 100).toString().padStart(2, '0')
    return "${if (neg) "-" else ""}$whole.$frac"
}

@Composable
fun DayStartSettings(
    hour: Int,
    onHourChange: (Int) -> Unit,
    accentColor: Color
) {
    // Local state while dragging; a single Firestore write on release
    var pendingHour by remember(hour) { mutableStateOf(hour) }
    val amPm = if (pendingHour == 0) "12:00 AM" else if (pendingHour < 12) "$pendingHour:00 AM" else if (pendingHour == 12) "12:00 PM" else "${pendingHour-12}:00 PM"

    SettingsGroupCard {
        Column(modifier = Modifier.padding(20.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("DAY START TIME", style = TabakTypography.labelSmall.copy(letterSpacing = 1.sp), color = TextPrimary)
                Text(amPm, style = TabakTypography.headlineMedium.copy(fontSize = 18.sp, fontWeight = FontWeight.Black, color = accentColor))
            }
            Spacer(modifier = Modifier.height(8.dp))
            Slider(
                value = pendingHour.toFloat(),
                onValueChange = { pendingHour = it.toInt() },
                onValueChangeFinished = { if (pendingHour != hour) onHourChange(pendingHour) },
                valueRange = 0f..23f,
                steps = 22,
                colors = SliderDefaults.colors(thumbColor = accentColor, activeTrackColor = accentColor, inactiveTrackColor = Color.White.copy(alpha = 0.05f))
            )
            Spacer(modifier = Modifier.height(8.dp))
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                listOf(0 to "Midnight", 4 to "4 AM", 6 to "6 AM", 12 to "Noon").forEach { (preset, label) ->
                    TabakChoiceChip(
                        selected = pendingHour == preset,
                        onClick = {
                            pendingHour = preset
                            if (preset != hour) onHourChange(preset)
                        },
                        label = label
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ExportDataSection(
    exportState: ExportState,
    onExport: (ExportFormat) -> Unit,
    onClear: () -> Unit,
    onSaveError: (String) -> Unit,
    accentColor: Color
) {
    val copyToClipboard = rememberClipboardCopier()
    // The file (or clipboard) has the export: finish, but keep a visible notice
    // when the account changed while it was being read (web Settings parity).
    val finishExport = {
        val warning = (exportState as? ExportState.Ready)?.inconsistencyWarning
        if (warning != null) onSaveError(warning) else onClear()
    }
    val fileSaver = rememberExportFileSaver { success: Boolean, error: String? ->
        if (success) {
            finishExport()
        } else if (error != null) {
            onSaveError(error)
        }
    }

    SettingsGroupCard {
        Column(modifier = Modifier.padding(20.dp)) {
            Text(
                "EXPORT DATA",
                style = TabakTypography.labelSmall.copy(
                    letterSpacing = 1.sp,
                    fontWeight = FontWeight.Black
                ),
                color = TextPrimary
            )
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                "Download a full copy of your profile, counters, daily counts, and historical entries.",
                style = TabakTypography.bodySmall,
                color = TextMuted
            )
            Spacer(modifier = Modifier.height(16.dp))

            when (exportState) {
                is ExportState.Idle -> {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Surface(
                            onClick = { onExport(ExportFormat.JSON) },
                            modifier = Modifier
                                .weight(1f)
                                .height(48.dp)
                                .tabakPressScale()
                                .semantics { contentDescription = "Export JSON" },
                            color = accentColor,
                            shape = MaterialTheme.shapes.small
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    "JSON",
                                    style = TabakTypography.labelSmall.copy(
                                        fontWeight = FontWeight.Black,
                                        letterSpacing = 1.sp
                                    ),
                                    color = Color.White
                                )
                            }
                        }
                        Surface(
                            onClick = { onExport(ExportFormat.CSV) },
                            modifier = Modifier
                                .weight(1f)
                                .height(48.dp)
                                .tabakPressScale()
                                .semantics { contentDescription = "Export CSV" },
                            color = Color.White.copy(alpha = 0.04f),
                            shape = MaterialTheme.shapes.small,
                            border = BorderStroke(1.dp, Color.White.copy(alpha = 0.06f))
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    "CSV",
                                    style = TabakTypography.labelSmall.copy(
                                        fontWeight = FontWeight.Black,
                                        letterSpacing = 1.sp
                                    ),
                                    color = TextPrimary
                                )
                            }
                        }
                    }
                }

                is ExportState.Exporting -> {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        if (fileSaver.isSaving) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(20.dp),
                                color = accentColor,
                                strokeWidth = 2.dp
                            )
                            Spacer(modifier = Modifier.width(12.dp))
                            Text(
                                "Saving to file…",
                                style = TabakTypography.bodySmall,
                                color = TextMuted
                            )
                        } else {
                            CircularProgressIndicator(
                                modifier = Modifier.size(20.dp),
                                color = accentColor,
                                strokeWidth = 2.dp
                            )
                            Spacer(modifier = Modifier.width(12.dp))
                            Text(
                                "Exporting your data…",
                                style = TabakTypography.bodySmall,
                                color = TextMuted
                            )
                        }
                    }
                }

                is ExportState.Ready -> {
                    val (content, format) = exportState
                    val now = kotlin.time.Clock.System.now().toString()
                    val dateStr = now.substring(0, 10) // YYYY-MM-DD
                    val filename = if (format == ExportFormat.JSON) {
                        "tabakpp-data-$dateStr.json"
                    } else {
                        "tabakpp-history-$dateStr.csv"
                    }
                    val mimeType = if (format == ExportFormat.JSON) "application/json" else "text/csv"

                    // Auto-trigger file save when content is ready (spec item 17)
                    LaunchedEffect(exportState) {
                        fileSaver.save(content, filename, mimeType)
                    }

                    // Show "Saving…" state with optional clipboard fallback
                    if (fileSaver.isSaving) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.Center,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(20.dp),
                                color = accentColor,
                                strokeWidth = 2.dp
                            )
                            Spacer(modifier = Modifier.width(12.dp))
                            Text(
                                "Saving to file…",
                                style = TabakTypography.bodySmall,
                                color = TextMuted
                            )
                        }
                    } else {
                        Text(
                            "${format.name} export ready — pick a location to save.",
                            style = TabakTypography.bodySmall,
                            color = TextMuted
                        )
                        Spacer(modifier = Modifier.height(12.dp))
                        Surface(
                            onClick = {
                                copyToClipboard(content, "Export (${format.name})")
                                finishExport()
                            },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(44.dp)
                                .tabakPressScale()
                                .semantics { contentDescription = "Copy export to clipboard" },
                            color = Color.White.copy(alpha = 0.04f),
                            shape = MaterialTheme.shapes.small,
                            border = BorderStroke(1.dp, Color.White.copy(alpha = 0.06f))
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.Center
                            ) {
                                Icon(
                                    imageVector = Icons.Default.ContentCopy,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp),
                                    tint = TextPrimary
                                )
                                Spacer(modifier = Modifier.width(8.dp))
                                Text(
                                    "Copy to clipboard",
                                    style = TabakTypography.labelSmall.copy(
                                        fontWeight = FontWeight.Black,
                                        letterSpacing = 1.sp
                                    ),
                                    color = TextPrimary
                                )
                            }
                        }
                    }
                }

                is ExportState.Error -> {
                    Text(
                        exportState.message,
                        style = TabakTypography.bodySmall,
                        color = ErrorColor
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                    Surface(
                        onClick = { onClear() },
                        modifier = Modifier
                            .wrapContentWidth()
                            .height(40.dp)
                            .tabakPressScale()
                            .semantics { contentDescription = "Dismiss export error" },
                        color = Color.White.copy(alpha = 0.04f),
                        shape = MaterialTheme.shapes.small,
                        border = BorderStroke(1.dp, Color.White.copy(alpha = 0.06f))
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(
                                "Dismiss",
                                style = TabakTypography.labelSmall.copy(
                                    fontWeight = FontWeight.Black,
                                    letterSpacing = 1.sp
                                ),
                                color = accentColor
                            )
                        }
                    }
                }
            }
        }
    }
}
