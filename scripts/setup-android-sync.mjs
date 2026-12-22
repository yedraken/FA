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

// Version shown in Android's app info. The code comes from the version alone, so builds of one version can replace
// each other in either direction.
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const [major, minor, patch] = version.split(/[.-]/).map(Number);
const gradlePath = path.join(root, "android", "app", "build.gradle");
const gradle = fs.readFileSync(gradlePath, "utf8");
const stamped = gradle
  .replace(/versionCode\s+\d+/, `versionCode ${major * 10000 + minor * 100 + patch}`)
  .replace(/versionName\s+"[^"]*"/, `versionName "${version}"`);
if (!stamped.includes(`versionName "${version}"`)) throw Error("Could not set the Android version");
fs.writeFileSync(gradlePath, stamped);

// Reapply after cap add/sync. Do not depend on a checked-in Android project.
for (const file of ["RecallWidget.java", "RecallLaunch.java", "PatientSpeech.java"]) {
  fs.copyFileSync(path.join(root, "scripts", "capacitor-plugins", file), path.join(androidJavaDir, file));
}
const activity = fs.readFileSync(mainActivityPath, "utf8");
if (!activity.includes("registerPlugin(RecallLaunch.class)")) {
  const updated = activity.replace("registerPlugin(MqbFileSyncPlugin.class);",
    "registerPlugin(MqbFileSyncPlugin.class);\n        registerPlugin(RecallLaunch.class);");
  if (activity === updated) throw Error("Could not install Quick Recall launcher");
  fs.writeFileSync(mainActivityPath, updated);
}
const withRecall = fs.readFileSync(mainActivityPath, "utf8");
if (!withRecall.includes("registerPlugin(PatientSpeech.class)")) {
  fs.writeFileSync(mainActivityPath,withRecall.replace("registerPlugin(RecallLaunch.class);","registerPlugin(RecallLaunch.class);\n        registerPlugin(PatientSpeech.class);"));
}
const main = path.join(root, "android/app/src/main");
const manifest = path.join(main, "AndroidManifest.xml");
let xml = fs.readFileSync(manifest, "utf8");
if (!xml.includes("android.intent.action.TTS_SERVICE")) {
  const intent='<intent><action android:name="android.intent.action.TTS_SERVICE"/></intent>';
  xml=xml.includes("</queries>")?xml.replace("</queries>",intent+"</queries>"):xml.replace("</manifest>","<queries>"+intent+"</queries></manifest>");
  fs.writeFileSync(manifest,xml);
}
if (!xml.includes("android:largeHeap=")) {
  xml = xml.replace("<application", '<application android:largeHeap="true"');
  fs.writeFileSync(manifest, xml);
}
if (!xml.includes(".RecallWidget")) {
  if (!xml.includes("</application>")) throw Error("Missing Android application");
  fs.writeFileSync(manifest, xml.replace("</application>", `
        <receiver android:name=".RecallWidget" android:exported="false" android:label="Quick Recall">
            <intent-filter><action android:name="android.appwidget.action.APPWIDGET_UPDATE"/></intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/quick_recall"/>
        </receiver>
    </application>`));
}
for (const folder of ["xml","layout"]) fs.mkdirSync(path.join(main,"res",folder),{recursive:true});
fs.writeFileSync(path.join(main,"res/xml/quick_recall.xml"), `<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
 android:minWidth="110dp" android:minHeight="48dp" android:initialLayout="@layout/quick_recall"
 android:updatePeriodMillis="0" android:resizeMode="horizontal" android:widgetCategory="home_screen"/>`);
fs.writeFileSync(path.join(main,"res/layout/quick_recall.xml"), `<TextView xmlns:android="http://schemas.android.com/apk/res/android"
 android:id="@+id/recall_start" android:layout_width="match_parent" android:layout_height="match_parent"
 android:gravity="center" android:background="#115E59" android:padding="8dp" android:textColor="#FFFFFF"
 android:textStyle="bold" android:textSize="16sp" android:text="Quick Recall  ›"/>`);
