// Copies MqbFileSyncPlugin.java into android/app/src/main/java/com/fastep1/qbank/
// and registers it in MainActivity.java when the Capacitor Android project exists.
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const androidJavaDir = path.join(root, "android", "app", "src", "main", "java", "com", "fastep1", "qbank");
const srcPlugin = path.join(root, "scripts", "capacitor-plugins", "MqbFileSyncPlugin.java");

if (!fs.existsSync(androidJavaDir)) {
  console.log("[setup-android-sync] android/ project not initialized yet; skipping plugin copy.");
  process.exit(0);
}

const destPlugin = path.join(androidJavaDir, "MqbFileSyncPlugin.java");
fs.copyFileSync(srcPlugin, destPlugin);
console.log("[setup-android-sync] copied MqbFileSyncPlugin.java ->", destPlugin);

const mainActivityPath = path.join(androidJavaDir, "MainActivity.java");
if (fs.existsSync(mainActivityPath)) {
  let code = fs.readFileSync(mainActivityPath, "utf8");
  if (!code.includes("registerPlugin(MqbFileSyncPlugin.class)")) {
    if (!code.includes("import android.os.Bundle;")) {
      code = code.replace(/package\s+[^;]+;/, (m) => `${m}\n\nimport android.os.Bundle;`);
    }
    if (/onCreate\s*\(/.test(code)) {
      code = code.replace(/super\.onCreate\(savedInstanceState\);/, "registerPlugin(MqbFileSyncPlugin.class);\n        super.onCreate(savedInstanceState);");
    } else {
      code = code.replace(
        /public class MainActivity extends BridgeActivity\s*\{/,
        `public class MainActivity extends BridgeActivity {\n    @Override\n    public void onCreate(Bundle savedInstanceState) {\n        registerPlugin(MqbFileSyncPlugin.class);\n        super.onCreate(savedInstanceState);\n    }`,
      );
    }
    fs.writeFileSync(mainActivityPath, code, "utf8");
    console.log("[setup-android-sync] registered MqbFileSyncPlugin in MainActivity.java");
  }
}
