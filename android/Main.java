package studio.ivory.companion;
import android.app.*;import android.os.*;import android.webkit.*;import android.media.midi.*;import android.content.*;import android.graphics.*;import android.graphics.pdf.*;import java.io.*;import android.util.Base64;import org.json.JSONObject;
public class Main extends Activity {
 WebView web; MidiManager manager; MidiDevice device; MidiOutputPort port; int gen;
 Handler ui=new Handler(Looper.getMainLooper());
 void js(String s){ui.post(()->{if(!isDestroyed())web.evaluateJavascript(s,null);});}
 MidiManager.DeviceCallback callback=new MidiManager.DeviceCallback(){
 public void onDeviceAdded(MidiDeviceInfo d){connect();}
 public void onDeviceRemoved(MidiDeviceInfo d){connect();}
 };
 void disconnect(){gen++;try{if(port!=null)port.close();if(device!=null)device.close();}catch(Exception ignored){}device=null;port=null;}
 void connect(){
 disconnect();int g=gen;js("statusMidi('Connect USB MIDI')");
 if(manager==null)return;
 for(MidiDeviceInfo info:manager.getDevices())if(info.getType()==MidiDeviceInfo.TYPE_USB&&info.getOutputPortCount()>0){
 manager.openDevice(info,d->{if(d==null)return;if(gen!=g){try{d.close();}catch(Exception ignored){}return;}
 device=d;port=d.openOutputPort(0);if(port==null)return;
 port.connect(new MidiReceiver(){int status,first=-1;
 public synchronized void onSend(byte[] data,int off,int count,long t){
 for(int i=off;i<off+count;i++){int v=data[i]&255;if(v>=248)continue;
 if(v>=128){status=v&240;first=-1;}else if(status==144){if(first<0)first=v;else{if(v>0)js("hit("+first+",true)");first=-1;}}}
 }});
 js("statusMidi('USB MIDI connected')");},ui);break;}
 }
 protected void onCreate(Bundle b){super.onCreate(b);web=new WebView(this);setContentView(web);
 web.setOnApplyWindowInsetsListener((v,i)->{v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i;});
 web.setWebViewClient(new WebViewClient(){
 public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){return !r.getUrl().toString().startsWith(BASE);}
 public void onReceivedError(WebView w,WebResourceRequest r,WebResourceError e){
 if(r.isForMainFrame()&&!isFinishing())new AlertDialog.Builder(Main.this).setTitle("Cannot reach Ivory Studio").setMessage("Check that the PC is running and your tablet is on the home network. "+e.getDescription()).setPositiveButton("Retry",(d,i)->web.loadUrl(BASE)).setNegativeButton("Close",(d,i)->finish()).show();}
 });
 web.setWebChromeClient(new WebChromeClient(){
 public boolean onShowFileChooser(WebView w,ValueCallback<android.net.Uri[]> c,FileChooserParams params){
 if(callbackFile!=null)callbackFile.onReceiveValue(null);
 callbackFile=c;startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),2);return true;}
 });web.setKeepScreenOn(true);WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setMediaPlaybackRequiresUserGesture(false);
 web.addJavascriptInterface(this,"TabletMidi");manager=(MidiManager)getSystemService(MIDI_SERVICE);
 web.loadUrl(BASE);}
 protected void onResume(){super.onResume();if(manager!=null)manager.registerDeviceCallback(callback,ui);connect();}
 protected void onPause(){disconnect();if(manager!=null)manager.unregisterDeviceCallback(callback);js("stopPlay()");super.onPause();}
 protected void onDestroy(){web.destroy();super.onDestroy();}
 @JavascriptInterface public void scan(){ui.post(this::connect);}

 static final String BASE=HostConfig.URL;
 ValueCallback<android.net.Uri[]> callbackFile;
 protected void onActivityResult(int r,int result,Intent data){super.onActivityResult(r,result,data);
 if(r==2&&callbackFile!=null){callbackFile.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data));callbackFile=null;}}
}
