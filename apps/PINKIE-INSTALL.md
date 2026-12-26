# Pinkie 手机版：内测安装（安卓、苹果）

不花钱，不上架，只在自己人里传。

这些步骤还没有在真机上完整走过一遍，哪一步对不上，记下来告诉我们。

## 安卓

不用电脑编译，直接装测试包。手机要 Android 12 或更新。

1. 登录 GitHub，打开[安卓打包记录](https://github.com/Cle0726/cle-core/actions/workflows/android.yml?query=branch%3Amain)。
2. 点最上面打勾的那次，拉到页面底部 Artifacts，下载 `pinkie-android-debug`，解压出 `.apk`。
3. 把 `.apk` 放到手机上点开，按提示允许「安装未知应用」，安装。

要知道的：

- 没有 7 天过期，也不限几台手机。
- 每次打包用的签名钥匙都不一样，新包不能直接盖在旧包上。更新时先卸载旧的再装新的，手机里存的配对和没发出去的话会一起清掉。
- 网页上的包保存 90 天。下载的人可以把 `.apk` 直接发给别人。
- 这个页面不会自动打新包。要新的，请有仓库权限的人在页面上点 Run workflow。

## 苹果

每个人用自己的 Mac 和自己的苹果账号装。

### 先准备

- 一台能装 Xcode 26 或更新版本的 Mac（自动检查用的是 26.6）。
- iPhone 或 iPad，系统 18 或更新，一根数据线。
- 一个苹果账号，免费的就行。
- 从 App Store 装 Xcode，打开一次，按提示装好 iOS 组件。
- 装 [Homebrew](https://brew.sh)，然后在「终端」里运行 `brew install xcodegen`。

### 第一次安装

1. 下载代码：

   ```sh
   git clone --depth 1 https://github.com/Cle0726/cle-core.git
   cd cle-core/apps/ios/Pinkie
   ```

2. 起一个只属于你的包名。把 `yourname` 换成你自己的英文名加几个数字，别照抄：

   ```sh
   echo 'PINKIE_ID_PREFIX = com.yourname' > Signing.local.xcconfig
   ```

   包名在苹果那边不能和别人重复。这个文件只在你电脑上，不会提交。

3. 生成并打开工程：

   ```sh
   xcodegen generate
   open Pinkie.xcodeproj
   ```

4. Xcode 菜单 Settings → Accounts（有的版本叫 Apple Accounts），点 + 登录你的苹果账号。
5. 左侧点最上面的 Pinkie → TARGETS 里选 Pinkie → Signing & Capabilities → 勾上 Automatically manage signing，Team 选带 (Personal Team) 的那个。再对 PinkieShare 做一遍。
6. 用数据线插上手机，手机上点「信任」。在 Xcode 顶部的设备列表里选你的手机。
7. 手机上打开「设置 → 隐私与安全性 → 开发者模式」，按提示重启。看不到这个开关时，先保持插线、让 Xcode 开着。
8. 点 Xcode 左上角的 ▶。第一次要下载依赖（要能访问 GitHub），会久一些。
9. 手机提示开发者不受信任时：「设置 → 通用 → VPN与设备管理」→ 点你的账号 → 信任，再打开 Pinkie。

### 免费账号的限制

来自[苹果的说明](https://developer.apple.com/support/compare-memberships/)：

- 装一次能用 7 天。过期后打不开，插回 Mac 再点一次 ▶，不用先删 App。
- 一个账号最多 3 台设备，一台设备最多装 3 个这样自己签名的 App。
- 一个账号 7 天内最多注册 10 个包名。这个 App 占 2 个，所以包名定了就别老换。
- 不能用苹果推送（现在的版本本来也没接）。

### 以后更新

```sh
cd cle-core
git pull
cd apps/ios/Pinkie
xcodegen generate
```

然后打开工程，Team 要重新选一次（第 5 步），再点 ▶。

### 常见问题

- 提示包名不可用（`Failed to register bundle identifier`）：换一个名字写进 `Signing.local.xcconfig`，再运行 `xcodegen generate`。
- 提示免费账号装的 App 太多：先在手机上删掉一个别的自己签名的 App。

## 装好以后

要和电脑配对，电脑端得带手机功能。到 v2.5.57 为止的电脑端发布版还没有。
