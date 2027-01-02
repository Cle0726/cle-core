package ai.openclaw.app.pinkie;

import android.util.AtomicFile;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;

/**
 * Windows host only, registered by src/testWindows/resources. Robolectric SDK 34 calls
 * File.renameTo for the final rename(2). The Windows JVM refuses to replace the old file,
 * even on success of every preceding write. Keep AtomicFile's real reads, flush and rollback.
 */
@Implements(value = AtomicFile.class, minSdk = 34, maxSdk = 34)
public final class WindowsAtomicRename {
  @Implementation
  protected static void rename(File source, File target) throws IOException {
    if (File.separatorChar != '\\') {
      throw new AssertionError("Windows-only test resource loaded on another platform");
    }
    if (target.isDirectory()) {
      Files.delete(target.toPath());
    }
    Files.move(
        source.toPath(),
        target.toPath(),
        StandardCopyOption.ATOMIC_MOVE,
        StandardCopyOption.REPLACE_EXISTING);
  }
}
