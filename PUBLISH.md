# 发布一次，之后一条命令

DSH 的安装输入接受四种来源：npm 包名、Git 地址（`github:用户/仓库`）、tarball URL、本地绝对路径。
所以只要这个文件夹有一个公开地址，任何设备上就只需要输入一条指令。

以下二选一。

## A. GitHub（推荐，不需要 npm 账号）

1. 在 GitHub 网页新建一个空仓库，名字 `dsh-memory-capsule`，**不要**勾选自动生成 README。
2. 在这个文件夹里执行（把 `<你>` 换成你的 GitHub 用户名）：

   ```sh
   git remote add origin https://github.com/<你>/dsh-memory-capsule.git
   git branch -M main
   git push -u origin main
   ```

3. 之后在任何设备上：

   ```sh
   dsh plugin install github:<你>/dsh-memory-capsule
   ```

   电脑桌面版也可以：Plugins → Add plugin → 粘贴同一个 `github:<你>/dsh-memory-capsule`。

固定到某个提交（避免上游改动）：

```sh
dsh plugin install github:<你>/dsh-memory-capsule#<40位commit>
```

## B. npm

1. 把 `package.json` 的 `name` 改成你拥有的、未被占用的名字（例如 `@你的scope/dsh-memory-capsule`），并去掉 `"private": true`。
2. 登录并发布：

   ```sh
   npm login
   npm publish --access public
   ```

3. 之后任何设备：

   ```sh
   dsh plugin install @你的scope/dsh-memory-capsule
   ```

## 更新

改了代码并推上去之后，重新安装即可（GitHub 源按提交比较；本地已装版本要先移除再装）：

```sh
dsh plugin remove @local/dsh-memory-capsule
dsh plugin install github:<你>/dsh-memory-capsule
```

桌面版：Plugins 里对该插件点更新，或先移除再添加。

## 说明

- 插件是纯本地代码，没有依赖、没有构建、没有网络请求；安装过程不会执行任何安装脚本。
- 公开仓库前确认文件里没有个人数据：记忆内容存在每台设备的 `~/.dsh/memory/`，不在这个仓库里。
- 私有仓库也能装，但凭据会写进 profile 的依赖记录；不建议把 token 放进 URL。
