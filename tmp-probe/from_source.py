"""临时量测：用源码启动碧琪，资源（运行时、界面、签名清单）用已发布的 2.5.60 安装包。

只在测试机上用。正式版才开的装机核对在这里照样打开，对的是发布时的签名清单。
用法：python from_source.py <源码目录> <安装包 _internal 目录>
"""
import sys
from pathlib import Path

source = Path(sys.argv[1]).resolve()
internal = Path(sys.argv[2]).resolve()
sys.path.insert(0, str(source / "app"))
sys.frozen = True
sys._MEIPASS = str(internal)

import package_integrity  # noqa: E402

package_integrity.release_check = lambda: package_integrity.PackageCheck(internal.parent)

import super_pinkie  # noqa: E402
import windows_desktop  # noqa: E402

super_pinkie.utf8_console()
windows_desktop.run_desktop(super_pinkie.resource_path(), super_pinkie.prepare_bundled_desktop, None)
