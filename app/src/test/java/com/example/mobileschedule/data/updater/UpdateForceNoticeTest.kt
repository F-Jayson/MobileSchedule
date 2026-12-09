package com.example.mobileschedule.data.updater

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 校验发布说明中的强制更新标记识别。
 *
 * GitHub Release 正文没有结构化字段，AppUpdateChecker 依赖这些标记决定是否把更新设为强制；
 * 识别漏掉会让强制更新退化成可关闭提示，识别过多会让普通版本变成无法关闭的对话框。
 */
class UpdateForceNoticeTest {

    @Test
    fun detectsBracketMarkerCaseInsensitively() {
        assertTrue(isForceUpdateNotice("普通说明\n[force-update]\n更多说明"))
        assertTrue(isForceUpdateNotice("[FORCE-UPDATE]"))
    }

    @Test
    fun detectsChineseMandatoryMarker() {
        assertTrue(isForceUpdateNotice("【强制更新】本版本修复了数据丢失问题"))
    }

    @Test
    fun detectsExplicitMandatoryWording() {
        assertTrue(isForceUpdateNotice("本版本必须更新：数据库结构已升级，旧版本无法继续使用。"))
    }

    @Test
    fun ignoresRegularReleaseNotes() {
        assertFalse(isForceUpdateNotice("### 新增\n- 支持课表导出\n- 修复若干问题"))
        assertFalse(isForceUpdateNotice(""))
        assertFalse(isForceUpdateNotice("   "))
    }
}
