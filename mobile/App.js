import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import AsyncStorage from '@react-native-async-storage/async-storage';

const DEFAULT_SERVER_URL = 'http://212.90.121.97:3042';
const STORAGE_KEY = 'fi_cmis_server_url';

function MainApp() {
  const webViewRef = useRef(null);
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [draftUrl, setDraftUrl] = useState(DEFAULT_SERVER_URL);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [canGoBack, setCanGoBack] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Load saved server URL on startup
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((saved) => {
        if (saved && saved.trim().startsWith('http')) {
          setServerUrl(saved.trim());
          setDraftUrl(saved.trim());
        }
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  // Android hardware back button navigates inside WebView first
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (settingsOpen) {
        setSettingsOpen(false);
        return true;
      }
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [canGoBack, settingsOpen]);

  const handleSaveServer = async () => {
    let cleaned = draftUrl.trim().replace(/\/+$/, '');
    if (!cleaned) cleaned = DEFAULT_SERVER_URL;
    if (!/^https?:\/\//i.test(cleaned)) {
      cleaned = `http://${cleaned}`;
    }
    try {
      await AsyncStorage.setItem(STORAGE_KEY, cleaned);
    } catch {}
    setServerUrl(cleaned);
    setDraftUrl(cleaned);
    setHasError(false);
    setLoading(true);
    setSettingsOpen(false);
  };

  const handleResetDefault = async () => {
    try {
      await AsyncStorage.removeItem(STORAGE_KEY);
    } catch {}
    setServerUrl(DEFAULT_SERVER_URL);
    setDraftUrl(DEFAULT_SERVER_URL);
    setHasError(false);
    setLoading(true);
    setSettingsOpen(false);
  };

  const handleRetry = () => {
    setHasError(false);
    setLoading(true);
    if (webViewRef.current) {
      webViewRef.current.reload();
    }
  };

  if (!ready) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar style="light" backgroundColor="#0f172a" />
        <View style={styles.centerBox}>
          <Image source={require('./assets/icon.png')} style={styles.logoImg} />
          <Text style={styles.brandTitle}>FI-CMIS Mobile</Text>
          <ActivityIndicator size="large" color="#3b82f6" style={{ marginTop: 18 }} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right', 'bottom']}>
      <StatusBar style="light" backgroundColor="#0f172a" />

      {hasError ? (
        <View style={styles.centerBox}>
          <View style={[styles.logoBadge, { backgroundColor: '#be123c' }]}>
            <Text style={styles.logoPlus}>!</Text>
          </View>
          <Text style={styles.brandTitle}>Unable to Reach FI-CMIS</Text>
          <Text style={styles.errorSub}>
            Could not connect to {serverUrl}. Check your mobile data or Wi-Fi connection and try again.
          </Text>
          {errorMessage ? <Text style={styles.errorDetail}>{errorMessage}</Text> : null}

          <View style={styles.actionRow}>
            <Pressable style={styles.primaryBtn} onPress={handleRetry}>
              <Text style={styles.primaryBtnText}>Retry Connection</Text>
            </Pressable>
            <Pressable style={styles.secondaryBtn} onPress={() => setSettingsOpen(true)}>
              <Text style={styles.secondaryBtnText}>Server Settings</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.webWrap}>
          <WebView
            ref={webViewRef}
            source={{ uri: serverUrl }}
            style={styles.webview}
            originWhitelist={['*']}
            mixedContentMode="compatibility"
            setSupportMultipleWindows={false}
            javaScriptEnabled
            domStorageEnabled
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            pullToRefreshEnabled
            startInLoadingState={false}
            onLoadStart={() => setLoading(true)}
            onLoadEnd={() => setLoading(false)}
            onNavigationStateChange={(nav) => setCanGoBack(nav.canGoBack)}
            onRenderProcessGone={() => {
              setLoading(false);
              setHasError(true);
              setErrorMessage('WebView renderer restarted. Tap Retry Connection.');
            }}
            onError={(e) => {
              setLoading(false);
              setHasError(true);
              setErrorMessage(e.nativeEvent?.description || 'Network unreachable');
            }}
            onHttpError={(e) => {
              if (e.nativeEvent?.statusCode >= 500) {
                setLoading(false);
                setHasError(true);
                setErrorMessage(`Server returned HTTP ${e.nativeEvent.statusCode}`);
              }
            }}
          />

          {loading && (
            <View style={styles.loadingOverlay} pointerEvents="none">
              <View style={styles.loadingPill}>
                <ActivityIndicator size="small" color="#60a5fa" />
                <Text style={styles.loadingText}>Connecting to FI-CMIS...</Text>
              </View>
            </View>
          )}

          {/* Subtle floating server settings trigger */}
          <Pressable
            onPress={() => setSettingsOpen(true)}
            style={styles.fab}
            accessibilityLabel="Server Settings"
          >
            <Text style={styles.fabText}>⚙</Text>
          </Pressable>
        </View>
      )}

      {/* Server URL Configuration Modal */}
      <Modal
        visible={settingsOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSettingsOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>FI-CMIS Server Connection</Text>
            <Text style={styles.modalDesc}>
              Point this field device to your Family Impact server address.
            </Text>

            <Text style={styles.inputLabel}>Server URL</Text>
            <TextInput
              value={draftUrl}
              onChangeText={setDraftUrl}
              placeholder={DEFAULT_SERVER_URL}
              placeholderTextColor="#64748b"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={styles.input}
            />

            <View style={styles.modalActions}>
              <Pressable style={styles.ghostBtn} onPress={handleResetDefault}>
                <Text style={styles.ghostBtnText}>Reset Default</Text>
              </Pressable>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable style={styles.secondaryBtn} onPress={() => setSettingsOpen(false)}>
                  <Text style={styles.secondaryBtnText}>Cancel</Text>
                </Pressable>
                <Pressable style={styles.primaryBtn} onPress={handleSaveServer}>
                  <Text style={styles.primaryBtnText}>Connect</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || 'Unexpected application error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.centerBox}>
          <View style={[styles.logoBadge, { backgroundColor: '#be123c' }]}>
            <Text style={styles.logoPlus}>!</Text>
          </View>
          <Text style={styles.brandTitle}>FI-CMIS Recovery Mode</Text>
          <Text style={styles.errorSub}>
            An unexpected error occurred on startup. Tap below to reload.
          </Text>
          <Text style={styles.errorDetail}>{this.state.message}</Text>
          <Pressable
            style={[styles.primaryBtn, { marginTop: 20 }]}
            onPress={() => this.setState({ hasError: false, message: '' })}
          >
            <Text style={styles.primaryBtnText}>Reload App</Text>
          </Pressable>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <SafeAreaProvider>
        <MainApp />
      </SafeAreaProvider>
    </AppErrorBoundary>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f172a',
  },
  webWrap: {
    flex: 1,
    backgroundColor: '#f4f7fb',
  },
  webview: {
    flex: 1,
    backgroundColor: '#f4f7fb',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    backgroundColor: '#0f172a',
  },
  logoImg: {
    width: 96,
    height: 96,
    borderRadius: 24,
    marginBottom: 18,
  },
  logoBadge: {
    width: 72,
    height: 72,
    borderRadius: 22,
    backgroundColor: '#2563eb',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
    elevation: 6,
  },
  logoPlus: {
    color: '#ffffff',
    fontSize: 38,
    fontWeight: '800',
    lineHeight: 42,
  },
  brandTitle: {
    color: '#ffffff',
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
  errorSub: {
    color: '#cbd5e1',
    fontSize: 14,
    textAlign: 'center',
    marginTop: 10,
    lineHeight: 20,
    maxWidth: 320,
  },
  errorDetail: {
    color: '#fda4af',
    fontSize: 12,
    marginTop: 8,
    textAlign: 'center',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 24,
  },
  loadingOverlay: {
    position: 'absolute',
    top: 14,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  loadingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(15, 23, 42, 0.92)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.25)',
  },
  loadingText: {
    color: '#f8fafc',
    fontSize: 12,
    fontWeight: '600',
  },
  fab: {
    position: 'absolute',
    right: 14,
    bottom: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  fabText: {
    color: '#e2e8f0',
    fontSize: 18,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#1e293b',
    borderRadius: 20,
    padding: 22,
    borderWidth: 1,
    borderColor: '#334155',
  },
  modalTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '800',
  },
  modalDesc: {
    color: '#94a3b8',
    fontSize: 13,
    marginTop: 6,
    marginBottom: 16,
  },
  inputLabel: {
    color: '#cbd5e1',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 6,
    textTransform: 'uppercase',
  },
  input: {
    backgroundColor: '#0f172a',
    color: '#ffffff',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 20,
  },
  primaryBtn: {
    backgroundColor: '#2563eb',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  primaryBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  secondaryBtn: {
    backgroundColor: '#334155',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  secondaryBtnText: {
    color: '#f1f5f9',
    fontSize: 13,
    fontWeight: '600',
  },
  ghostBtn: {
    paddingVertical: 8,
  },
  ghostBtnText: {
    color: '#60a5fa',
    fontSize: 12,
    fontWeight: '600',
  },
});
