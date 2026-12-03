import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { controlVisualState, traverse } from "../src/focus-policy.ts";
import {
  backDestination,
  formatBytes,
  linkedHomeActions,
} from "../src/tv-policy.ts";

// player/android/ é saída de `npx expo prebuild` e está no .gitignore: sem ele,
// as asserções nativas são puladas em vez de falhar em um clone limpo.
const prebuildHint = "player/android/ ausente (prebuild não versionado); asserções nativas puladas.";

test("estado visual prioriza disabled, pressed e focused", () => {
  assert.equal(controlVisualState({ focused: true, pressed: false, disabled: false }), "focused");
  assert.equal(controlVisualState({ focused: true, pressed: true, disabled: false }), "pressed");
  assert.equal(controlVisualState({ focused: true, pressed: true, disabled: true }), "disabled");
});

test("travessia linear não cria wrap ou salto imprevisível", () => {
  const menu = ["continue", "sync", "switch", "configuration", "disconnect", "home", "exit"];
  assert.equal(traverse(menu, "continue", -1), "continue");
  assert.equal(traverse(menu, "sync", 1), "switch");
  assert.equal(traverse(menu, "exit", 1), "exit");
});

test("Back preserva vínculo e retorna à origem esperada", () => {
  assert.equal(backDestination("player", true), "settings");
  assert.equal(backDestination("settings", true), "player");
  assert.equal(backDestination("configuration", true), "settings");
  assert.equal(backDestination("find", false), "welcome");
  assert.equal(backDestination("pairing", false), "welcome");
  assert.equal(backDestination("manual", false), "welcome");
  assert.equal(backDestination("manual", true), "configuration");
  assert.equal(backDestination("about", true), "welcome");
  assert.equal(backDestination("disconnected", false), "welcome");
  assert.equal(backDestination("removed", false), "welcome");
  assert.equal(backDestination("welcome", true), null);
});

test("fallback nativo consome Back sem encerrar a Activity", (t) => {
  const activityUrl = new URL(
    "../android/app/src/main/java/com/korely/paineldigitalplayer/MainActivity.kt",
    import.meta.url,
  );
  const manifestUrl = new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url);
  if (!existsSync(activityUrl) || !existsSync(manifestUrl)) return t.skip(prebuildHint);
  const activity = readFileSync(activityUrl, "utf8");
  const fallback = activity.match(/override fun invokeDefaultOnBackPressed\(\) \{([\s\S]*?)\n  \}/)?.[1] ?? "";
  assert.match(fallback, /handlePlayerHardwareBack\("ON_BACK_PRESSED_DISPATCHER"\)/);
  assert.doesNotMatch(fallback, /finish|moveTaskToBack|onBackPressed|Toast/);
  assert.doesNotMatch(activity, /super\.invokeDefaultOnBackPressed\(\)/);
  assert.match(activity, /KEYCODE_BACK -> "KEYCODE_BACK"/);
  assert.match(activity, /KEYCODE_ESCAPE -> "KEYCODE_ESCAPE"/);
  assert.match(activity, /handlePlayerHardwareBack\("ON_BACK_PRESSED_DISPATCHER"\)/);
  assert.match(activity, /PlayerSystemModule\.emitHardwareBack\(\)/);
  assert.doesNotMatch(activity, /OnBackInvokedCallback|OnBackInvokedDispatcher/);
  assert.doesNotMatch(activity, /requestedOrientation|ActivityInfo|Configuration\.UI_MODE_TYPE_TELEVISION/);
  const manifest = readFileSync(manifestUrl, "utf8");
  assert.match(manifest, /android:enableOnBackInvokedCallback="false"/);
  assert.match(manifest, /android:allowBackup="false"/);
});

test("plugin impede restauração de estado legado e é idempotente no Back", () => {
  const plugin = readFileSync(
    new URL("../plugins/withAndroidTvPlayer.js", import.meta.url),
    "utf8",
  );
  assert.match(plugin, /application\.\$\["android:allowBackup"\] = "false"/);
  assert.match(plugin, /if \(!source\.includes\("onBackPressedDispatcher\.addCallback"\)\)/);
});

test("Home consome Back repetidamente e nunca aciona saída nativa", () => {
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  const backHandler = app.match(/const handleBackNavigation = useCallback\([\s\S]*?\n  \}, \[screen\]\)/)?.[0] ?? "";
  assert.match(app, /BackHandler\.addEventListener\(\s*"hardwareBackPress",\s*handleBackNavigation/);
  assert.match(app, /DeviceEventEmitter\.addListener\(\s*"playerHardwareBack",\s*handleBackNavigation/);
  assert.match(app, /hardwareSubscription\.remove\(\)/);
  assert.match(backHandler, /return true/);
  assert.doesNotMatch(backHandler, /exitApp|finish|return false/);
  let route = "welcome";
  for (let count = 0; count < 10; count += 1)
    route = backDestination(route, true) ?? route;
  assert.equal(route, "welcome");
});

test("estado v1 restaurado é descartado e não seleciona a conexão manual", () => {
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  const legacyBranch = app.match(/else if \(legacy\) \{([\s\S]*?)\n\s*\} else setBootState/)?.[1] ?? "";
  assert.match(legacyBranch, /removeItem\(LEGACY_CONFIG_KEY\)/);
  assert.match(legacyBranch, /setScreen\("welcome"\)/);
  assert.doesNotMatch(legacyBranch, /setScreen\("manual"\)|JSON\.parse/);
});

test("saída explícita existe somente na Home", () => {
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  assert.equal(app.match(/label="Sair do aplicativo"/g)?.length, 1);
  assert.equal(app.match(/onPress=\{confirmExit\}/g)?.length, 1);
  const confirmation = app.match(/function confirmExit\(\) \{[\s\S]*?\n  \}/)?.[0] ?? "";
  assert.match(confirmation, /"Sair do aplicativo\?"/);
  assert.match(confirmation, /text: "Cancelar", style: "cancel"/);
  assert.match(confirmation, /text: "Sair"[\s\S]*PlayerSystem\?\.exitApp[\s\S]*BackHandler\.exitApp\(\)/);
  assert.doesNotMatch(confirmation, /AsyncStorage|clearMediaCache|removeItem/);
});

test("Home expõe saída explícita além das ações de entrada", () => {
  assert.deepEqual(linkedHomeActions(true), ["Retomar reprodução", "Configuração avançada", "Sair do aplicativo"]);
  assert.deepEqual(linkedHomeActions(false), ["Começar", "Configuração avançada", "Sair do aplicativo"]);
});

test("cache usa unidade legível e tamanho real", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.match(formatBytes(1.8 * 1024 ** 3), /^1,8 GB$/);
});
