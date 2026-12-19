package xyz.viosarcade.octabrix;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    // The game lays out its HUD and menus in CSS pixels. By default the WebView enlarges all text by
    // the phone's font-size setting, which overflows and truncates labels inside fixed-size buttons
    // and boxes; the game has its own size controls instead (Customize Touch Controls > Size).
    getBridge().getWebView().getSettings().setTextZoom(100);
  }
}
