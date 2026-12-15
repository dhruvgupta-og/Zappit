import React, { useEffect, useMemo, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';
import { colors } from '../theme/colors';

// Small live map of the rider's last shared position (Leaflet + OpenStreetMap tiles).
// The page is built once; later positions are pushed in with injectJavaScript so the map doesn't reload.
export default function RiderMap({ lat, lng, height = 170 }: { lat: number; lng: number; height?: number }) {
  const ref = useRef<WebView>(null);
  const first = useRef({ lat, lng });

  const html = useMemo(() => `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>
html,body,#m{margin:0;height:100%;background:${colors.cardBg}}
.leaflet-tile-pane{filter:brightness(.75) saturate(.6) hue-rotate(185deg) invert(1)}
.r{width:34px;height:34px;border-radius:17px;background:${colors.primary};border:3px solid ${colors.bgColor};
box-shadow:0 0 0 6px rgba(255,193,7,.25);display:flex;align-items:center;justify-content:center;font:700 15px sans-serif;color:${colors.bgColor}}
.leaflet-control-attribution{font-size:9px;background:rgba(11,19,43,.7)!important;color:#A3ADC2}
.leaflet-control-attribution a{color:#A3ADC2}
</style></head><body><div id="m"></div><script>
var p=[${first.current.lat},${first.current.lng}];
var map=L.map('m',{zoomControl:false,attributionControl:true}).setView(p,17);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap'}).addTo(map);
var icon=L.divIcon({className:'',html:'<div class="r">&#9889;</div>',iconSize:[34,34],iconAnchor:[17,17]});
var mk=L.marker(p,{icon:icon}).addTo(map);
window.moveRider=function(a,b){var q=[a,b];mk.setLatLng(q);map.panTo(q,{animate:true});};
</script></body></html>`, []);

  useEffect(() => {
    if (lat === first.current.lat && lng === first.current.lng) return;
    ref.current?.injectJavaScript(`window.moveRider && window.moveRider(${Number(lat)},${Number(lng)}); true;`);
  }, [lat, lng]);

  return (
    <View style={[styles.wrap, { height }]}>
      <WebView
        ref={ref}
        originWhitelist={['*']}
        source={{ html }}
        style={{ flex: 1, backgroundColor: colors.cardBg }}
        scrollEnabled={false}
        javaScriptEnabled
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: 16, overflow: 'hidden', backgroundColor: colors.cardBg },
});
