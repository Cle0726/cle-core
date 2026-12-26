# 苹果 Pinkie：装到自己的 iPhone 上（内测，免费）

不花钱，不上架。每个人用自己的 Mac 和自己的苹果账号装。

这份步骤还没有在真机上完整走过一遍，哪一步对不上，记下来告诉我们。

## 先准备

- 一台能装 Xcode 26 或更新版本的 Mac（自动检查用的是 26.6）。
- iPhone 或 iPad，系统 18 或更新，一根数据线。
- 一个苹果账号，免费的就行。
- 从 App Store 装 Xcode，打开一次，按提示装好 iOS 组件。
- 装 [Homebrew](https://brew.sh)，然后在「终端」里运行 `brew install xcodegen`。

## 第一次安装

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

## 免费账号的限制

来自[苹果的说明](https://developer.apple.com/support/compare-memberships/)：

- 装一次能用 7 天。过期后打不开，插回 Mac 再点一次 ▶，不用先删 App。
- 一个账号最多 3 台设备，一台设备最多装 3 个这样自己签名的 App。
- 一个账号 7 天内最多注册 10 个包名。这个 App 占 2 个，所以包名定了就别老换。
- 不能用苹果推送（现在的版本本来也没接）。

## 以后更新

```sh
cd cle-core
git pull
cd apps/ios/Pinkie
xcodegen generate
```

然后打开工程，Team 要重新选一次（第 5 步），再点 ▶。

## 常见问题

- 提示包名不可用（`Failed to register bundle identifier`）：换一个名字写进 `Signing.local.xcconfig`，再运行 `xcodegen generate`。
- 提示免费账号装的 App 太多：先在手机上删掉一个别的自己签名的 App。

## 装好以后

要和电脑配对，电脑端得带手机功能。到 v2.5.57 为止的电脑端发布版还没有。
