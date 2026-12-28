package ai.openclaw.app.pinkie.update

import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import java.io.File

/** What the system would compare before letting one package replace another. */
internal data class ApkIdentity(
  val packageName: String,
  val versionCode: Long,
  /** SHA-256 of the certificates the package is signed with now. */
  val signers: Set<String>,
  /** Those, plus any earlier ones it proves it replaced. */
  val lineage: Set<String>,
)

/** Why [candidate] must not be installed over [installed], or null when it may. */
internal fun judgeApk(
  installed: ApkIdentity,
  candidate: ApkIdentity?,
  expected: PhoneUpdate,
): UpdateProblem? =
  when {
    candidate == null || candidate.signers.isEmpty() -> UpdateProblem.INSTALL_INVALID
    candidate.packageName != installed.packageName -> UpdateProblem.WRONG_PACKAGE
    candidate.versionCode <= installed.versionCode -> UpdateProblem.OLDER
    candidate.versionCode != expected.versionCode -> UpdateProblem.DAMAGED
    !sameSigner(installed, candidate.signers, candidate.lineage) -> UpdateProblem.SIGNATURE
    else -> null
  }

private fun sameSigner(
  installed: ApkIdentity,
  signers: Set<String>,
  lineage: Set<String>,
): Boolean =
  if (installed.signers.size > 1) {
    signers == installed.signers
  } else {
    installed.signers.any { it in lineage }
  }

internal fun PackageManager.installedIdentity(packageName: String): ApkIdentity {
  val info =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()))
    } else {
      @Suppress("DEPRECATION")
      getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
    }
  return info.identity() ?: ApkIdentity(packageName, info.longVersionCode, emptySet(), emptySet())
}

internal fun PackageManager.archiveIdentity(apk: File): ApkIdentity? {
  val info =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      getPackageArchiveInfo(apk.path, PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()))
    } else {
      @Suppress("DEPRECATION")
      getPackageArchiveInfo(apk.path, PackageManager.GET_SIGNING_CERTIFICATES)
    }
  return info?.identity()
}

private fun PackageInfo.identity(): ApkIdentity? {
  val signing = signingInfo ?: return null
  val signers =
    signing.apkContentsSigners
      .orEmpty()
      .map { sha256Hex(it.toByteArray()) }
      .toSet()
  val history =
    if (signing.hasMultipleSigners()) {
      emptyList()
    } else {
      signing.signingCertificateHistory
        .orEmpty()
        .map { sha256Hex(it.toByteArray()) }
    }
  return ApkIdentity(packageName, longVersionCode, signers, signers + history)
}
