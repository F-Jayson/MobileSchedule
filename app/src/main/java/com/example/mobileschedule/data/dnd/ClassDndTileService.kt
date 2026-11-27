package com.example.mobileschedule.data.dnd

import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import com.example.mobileschedule.data.preferences.AppPreferencesStore

/**
 * Android Quick Settings tile enabling one-tap toggle of automatic class Do-Not-Disturb mode
 * directly from the system notification shade.
 */
class ClassDndTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        refreshTile()
    }

    override fun onClick() {
        super.onClick()
        val store = AppPreferencesStore(applicationContext)
        val nextEnabled = !store.isClassDndEnabled()
        store.saveClassDndEnabled(nextEnabled)
        refreshTile()
    }

    private fun refreshTile() {
        val tile = qsTile ?: return
        val enabled = AppPreferencesStore(applicationContext).isClassDndEnabled()
        tile.state = if (enabled) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.label = "上课静音"
        tile.updateTile()
    }
}
