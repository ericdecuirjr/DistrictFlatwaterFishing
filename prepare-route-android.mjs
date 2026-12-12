// Run after Capacitor sync and MainActivity generation, before Gradle.
import {copyFileSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
export function prepareRoutes(root='android/app/src/main'){
 const pkg=join(root,'java/com/districtflatwater/fishing');
 for(const file of ['RoutePlugin.java','RouteService.java'])copyFileSync('native/'+file,join(pkg,file));
 const activity=join(pkg,'MainActivity.java'),manifest=join(root,'AndroidManifest.xml');
 let src=readFileSync(activity,'utf8'),xml=readFileSync(manifest,'utf8');
 const anchor='registerPlugin(DistrictPhotoImportPlugin.class);';
 if(!src.includes(anchor)||!xml.includes('<application')||!xml.includes('</application>'))throw Error('Android template changed');
 if(!src.includes('registerPlugin(RoutePlugin.class);'))
  src=src.replace(anchor,anchor+'\n    registerPlugin(RoutePlugin.class);');
 for(const name of ['FOREGROUND_SERVICE','FOREGROUND_SERVICE_LOCATION','POST_NOTIFICATIONS']){
  const permission='android.permission.'+name;
  if(!xml.includes('"'+permission+'"'))xml=xml.replace('<application','<uses-permission android:name="'+permission+'" />\n    <application');
 }
 if(!xml.includes('.RouteService"'))xml=xml.replace('</application>',
  '<service android:name=".RouteService" android:exported="false" android:stopWithTask="true" android:foregroundServiceType="location" />\n    </application>');
 writeFileSync(activity,src);
 writeFileSync(manifest,xml);
}
