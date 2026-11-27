package com.example.mobileschedule.ui.schedule

import com.example.mobileschedule.data.model.SectionTime
import com.example.mobileschedule.data.model.SemesterConfig
import com.example.mobileschedule.data.rules.ScheduleRules

/** FJNU standard 12-section timetable defaults; configured semester times always take precedence. */
internal object ScheduleDisplayDefaults {
    val fjnuStandardSections: List<SectionTime> = ScheduleRules.defaultSectionTimes

    fun forSection(config: SemesterConfig, section: Int): SectionTime? =
        config.sectionTimes.firstOrNull { it.section == section }
            ?: if (config.sectionTimes.isEmpty()) fjnuStandardSections.getOrNull(section - 1) else null

    fun forUnconfiguredSection(section: Int): SectionTime? = fjnuStandardSections.getOrNull(section - 1)
}
