# 移动端课表（release）R8 规则
#
# 目标：开启代码压缩与资源裁剪后仍能正常启动、序列化与崩溃定位。
# 规则保持最小必要集：库自带的 consumer rules 已经覆盖 Room、Hilt、OkHttp、
# Compose 与 kotlinx.serialization 的大部分需求，这里只补三类兜底。

# 1. 崩溃栈可读性：保留源文件名与行号，混淆类名。
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# 2. kotlinx.serialization：保留 @Serializable 类的伴生序列化器，
#    避免 JSON 解析在压缩后因序列化器被裁掉而抛 SerializationException。
#    生成器产出的序列化器整体保留：仅保留 descriptor 不足以覆盖嵌套类型。
-keepattributes RuntimeVisibleAnnotations,AnnotationDefault

-keep class **$$serializer {
    *;
}
-keepclasseswithmembers class * {
    kotlinx.serialization.KSerializer serializer(...);
}
# 覆盖整个 app 包（含 ui / data / campus 等所有 @Serializable 模型），
# 之前只限于 data.model 子包，其他模块新增的 @Serializable 类会漏掉。
-keep,includedescriptorclasses class com.example.mobileschedule.** {
    *** Companion;
}
-keepclasseswithmembers class com.example.mobileschedule.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# 3. 反射与可选依赖：OkHttp/Okio 在部分平台会引用未打包的可选类，
#    只关闭警告，不保留实现，避免误伤裁剪效果。
-dontwarn okhttp3.internal.platform.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
