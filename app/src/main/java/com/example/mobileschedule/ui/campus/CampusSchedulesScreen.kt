@file:OptIn(ExperimentalMaterial3Api::class)
package com.example.mobileschedule.ui.campus

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.mobileschedule.R
import com.example.mobileschedule.data.campus.CampusClassArchiveItem
import com.example.mobileschedule.data.campus.CampusRoomSummary
import com.example.mobileschedule.ui.common.AppBackIconButton
import com.example.mobileschedule.ui.common.AppPageTopBar
/** 校园课表页面的导航路由（`tab` 支持 `school` / `room` / `forecast`）。 */
fun campusSchedulesRoute(tab: String = "school"): String {
    val normalized = CampusSchedulesTab.fromRoute(tab).routeValue
    return "campus/schedules?tab=$normalized"
}

@Composable
fun CampusSchedulesRoute(
    onBack: () -> Unit,
    viewModel: CampusSchedulesViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    CampusSchedulesScreen(
        state = state,
        onBack = onBack,
        onRefresh = viewModel::refresh,
        onTabSelected = viewModel::selectTab,
        onTermSelected = viewModel::selectTerm,
        onCollegeSelected = viewModel::selectCollege,
        onGradeSelected = viewModel::selectGrade,
        onClassKeywordChange = viewModel::updateClassKeyword,
        onClassSelected = viewModel::openClass,
        onCloseClass = viewModel::closeClass,
        onWeekSelected = viewModel::selectWeek,
        onCampusSelected = viewModel::selectCampus,
        onBuildingSelected = viewModel::selectBuilding,
        onRoomKeywordChange = viewModel::updateRoomKeyword,
        onRoomSelected = viewModel::openRoom,
        onCloseRoom = viewModel::closeRoom,
        onRoomWeekSelected = viewModel::selectRoomWeek,
        onForecastTargetSelected = viewModel::selectForecastTarget,
        onForecastCollegeSelected = viewModel::selectForecastCollege,
        onForecastMajorSelected = viewModel::selectForecastMajor,
        onForecastGradeSelected = viewModel::selectForecastGrade,
        onComputeForecast = viewModel::computeForecast,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CampusSchedulesScreen(
    state: CampusSchedulesUiState,
    onBack: () -> Unit = {},
    onRefresh: () -> Unit = {},
    onTabSelected: (CampusSchedulesTab) -> Unit = {},
    onTermSelected: (String) -> Unit = {},
    onCollegeSelected: (String) -> Unit = {},
    onGradeSelected: (String) -> Unit = {},
    onClassKeywordChange: (String) -> Unit = {},
    onClassSelected: (CampusClassArchiveItem) -> Unit = {},
    onCloseClass: () -> Unit = {},
    onWeekSelected: (Int?) -> Unit = {},
    onCampusSelected: (String) -> Unit = {},
    onBuildingSelected: (String) -> Unit = {},
    onRoomKeywordChange: (String) -> Unit = {},
    onRoomSelected: (CampusRoomSummary) -> Unit = {},
    onCloseRoom: () -> Unit = {},
    onRoomWeekSelected: (Int?) -> Unit = {},
    onForecastTargetSelected: (String) -> Unit = {},
    onForecastCollegeSelected: (String) -> Unit = {},
    onForecastMajorSelected: (String) -> Unit = {},
    onForecastGradeSelected: (Int) -> Unit = {},
    onComputeForecast: () -> Unit = {},
) {
    Scaffold(
        modifier = Modifier.fillMaxSize().testTag("campus_schedules_page"),
        contentWindowInsets = WindowInsets(0),
        topBar = {
            AppPageTopBar(
                title = { Text(stringResource(R.string.campus_schedules_screen_003), fontWeight = FontWeight.Bold) },
                navigationIcon = { AppBackIconButton(onClick = onBack, testTag = "campus_schedules_back") },
                actions = {
                    IconButton(
                        onClick = onRefresh,
                        modifier = Modifier.testTag("campus_schedules_refresh"),
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_refresh),
                            contentDescription = stringResource(R.string.campus_schedules_screen_002),
                            modifier = Modifier.size(20.dp),
                        )
                    }
                },
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            CampusTabRow(selected = state.tab, onSelect = onTabSelected)
            Box(Modifier.fillMaxSize()) {
                when {
                    state.termsLoading && state.terms.isEmpty() -> LoadingBlock(stringResource(R.string.campus_schedules_screen_001))
                    state.terms.isEmpty() -> PublishHintBlock(state = state, onRefresh = onRefresh)
                    else -> when (state.tab) {
                        CampusSchedulesTab.SCHOOL -> SchoolScheduleTab(
                            state = state,
                            onTermSelected = onTermSelected,
                            onCollegeSelected = onCollegeSelected,
                            onGradeSelected = onGradeSelected,
                            onClassKeywordChange = onClassKeywordChange,
                            onClassSelected = onClassSelected,
                            onCloseClass = onCloseClass,
                            onWeekSelected = onWeekSelected,
                        )
                        CampusSchedulesTab.ROOM -> RoomScheduleTab(
                            state = state,
                            onTermSelected = onTermSelected,
                            onCampusSelected = onCampusSelected,
                            onBuildingSelected = onBuildingSelected,
                            onRoomKeywordChange = onRoomKeywordChange,
                            onRoomSelected = onRoomSelected,
                            onCloseRoom = onCloseRoom,
                            onRoomWeekSelected = onRoomWeekSelected,
                        )
                        CampusSchedulesTab.FORECAST -> ForecastTab(
                            state = state,
                            onTargetSelected = onForecastTargetSelected,
                            onCollegeSelected = onForecastCollegeSelected,
                            onMajorSelected = onForecastMajorSelected,
                            onGradeSelected = onForecastGradeSelected,
                            onCompute = onComputeForecast,
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun CampusTabRow(
    selected: CampusSchedulesTab,
    onSelect: (CampusSchedulesTab) -> Unit,
) {
    PrimaryTabRow(selectedTabIndex = selected.ordinal, modifier = Modifier.testTag("campus_tab_row")) {
        CampusSchedulesTab.entries.forEach { tab ->
            Tab(
                selected = tab == selected,
                onClick = { onSelect(tab) },
                text = { Text(tab.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                modifier = Modifier.testTag("campus_tab_${tab.routeValue}"),
            )
        }
    }
}

// -------------------------------------------------------------------- 全校课表
