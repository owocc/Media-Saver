import { StatusBar } from 'expo-status-bar';
import { useShareIntent } from 'expo-share-intent';
import {
  Button as UiButton,
  Host as UiHost,
  Switch as UiSwitch,
  TextInput as UiTextInput,
  useNativeState,
} from '@expo/ui';
import { LinearProgressIndicator } from '@expo/ui/jetpack-compose';
import { fillMaxWidth } from '@expo/ui/jetpack-compose/modifiers';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import {
  cancelDownload,
  enqueueDownload,
  isNativeDownloaderAvailable,
  listTasks,
  retryDownload,
  subscribeToTasks,
} from './src/download-service';
import {
  extractSupportedLinks,
  getPlatformColor,
  getPlatformLabel,
} from './src/link-parser';
import type { DownloadTask, ExtractedLink } from './src/types';

type Tab = 'home' | 'tasks' | 'settings';

const EMPTY_TEXT = '粘贴抖音、B站、X 或 YouTube 的分享文案';

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('home');
  const [input, setInput] = useState('');
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [includeThumbnail, setIncludeThumbnail] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const processedShareRef = useRef<string | null>(null);
  const nativeReady = isNativeDownloaderAvailable();

  const shareIntent = useShareIntent({
    debug: false,
    resetOnBackground: true,
  });

  const refreshTasks = useCallback(async () => {
    const storedTasks = await listTasks();
    setTasks(storedTasks);
  }, []);

  useEffect(() => {
    void refreshTasks();
    return subscribeToTasks(({ task }) => {
      setTasks((current) => {
        const withoutCurrent = current.filter((item) => item.id !== task.id);
        return [task, ...withoutCurrent].sort((a, b) => b.updatedAt - a.updatedAt);
      });
    });
  }, [refreshTasks]);

  const enqueueLinks = useCallback(
    async (links: ExtractedLink[], trigger: 'share' | 'paste') => {
      if (links.length === 0) {
        setNotice('没有识别到支持的平台链接');
        return;
      }

      if (!nativeReady) {
        setNotice('当前是普通 Expo 运行环境，请安装 MediaSaver Development Build 才能下载');
        setActiveTab('settings');
        return;
      }

      setIsSubmitting(true);
      setNotice(null);
      try {
        for (const link of links) {
          const task = await enqueueDownload({
            url: link.url,
            platform: link.platform,
            trigger,
            maxHeight: 1080,
            includeThumbnail,
            playlistMode: 'single',
          });
          setTasks((current) => [task, ...current.filter((item) => item.id !== task.id)]);
        }
        setInput('');
        setActiveTab('tasks');
        setNotice(`已加入 ${links.length} 个下载任务`);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : '加入下载任务失败');
      } finally {
        setIsSubmitting(false);
      }
    },
    [includeThumbnail, nativeReady],
  );

  useEffect(() => {
    if (!shareIntent.hasShareIntent) {
      return;
    }

    const sharedText = [shareIntent.shareIntent.text, shareIntent.shareIntent.webUrl].filter(Boolean).join('\n');
    if (!sharedText || processedShareRef.current === sharedText) {
      return;
    }

    processedShareRef.current = sharedText;
    setInput(sharedText);
    void enqueueLinks(extractSupportedLinks(sharedText), 'share');
    shareIntent.resetShareIntent();
  }, [enqueueLinks, shareIntent]);

  const activeTasks = useMemo(
    () => tasks.filter((task) => !['completed', 'canceled'].includes(task.status)),
    [tasks],
  );

  const completedTasks = useMemo(
    () => tasks.filter((task) => ['completed', 'partial'].includes(task.status)),
    [tasks],
  );

  const handlePaste = () => {
    void enqueueLinks(extractSupportedLinks(input), 'paste');
  };

  const handleCancel = async (task: DownloadTask) => {
    try {
      await cancelDownload(task.id);
    } catch {
      setNotice('取消任务失败');
    }
  };

  const handleRetry = async (task: DownloadTask) => {
    try {
      await retryDownload(task.id);
    } catch {
      setNotice('重试任务失败');
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      <View style={styles.appShell}>
        <View style={styles.header}>
          <View>
            <Text style={styles.eyebrow}>MEDIASAVER</Text>
            <Text style={styles.title}>随手存下来</Text>
          </View>
          <View style={[styles.statusDot, nativeReady ? styles.statusOnline : styles.statusOffline]} />
        </View>

        <View style={styles.content}>
          {activeTab === 'home' && (
            <HomeScreen
              input={input}
              isSubmitting={isSubmitting}
              notice={notice}
              onChangeInput={setInput}
              onSubmit={handlePaste}
              onShowTasks={() => setActiveTab('tasks')}
            />
          )}
          {activeTab === 'tasks' && (
            <TasksScreen
              activeTasks={activeTasks}
              completedTasks={completedTasks}
              onCancel={handleCancel}
              onRetry={handleRetry}
              onRefresh={refreshTasks}
            />
          )}
          {activeTab === 'settings' && (
            <SettingsScreen
              includeThumbnail={includeThumbnail}
              nativeReady={nativeReady}
              onChangeThumbnail={setIncludeThumbnail}
            />
          )}
        </View>

        <View style={styles.tabBar}>
          <TabButton label="下载" icon="＋" active={activeTab === 'home'} onPress={() => setActiveTab('home')} />
          <TabButton label="任务" icon="▤" active={activeTab === 'tasks'} onPress={() => setActiveTab('tasks')} badge={activeTasks.length} />
          <TabButton label="设置" icon="⚙" active={activeTab === 'settings'} onPress={() => setActiveTab('settings')} />
        </View>
      </View>
    </SafeAreaView>
  );
}

function HomeScreen({
  input,
  isSubmitting,
  notice,
  onChangeInput,
  onSubmit,
  onShowTasks,
}: {
  input: string;
  isSubmitting: boolean;
  notice: string | null;
  onChangeInput: (value: string) => void;
  onSubmit: () => void;
  onShowTasks: () => void;
}) {
  const links = useMemo(() => extractSupportedLinks(input), [input]);
  const nativeInputState = useNativeState(input);

  useEffect(() => {
    if (nativeInputState.value !== input) {
      nativeInputState.value = input;
    }
  }, [input, nativeInputState]);

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView contentContainerStyle={styles.homeContent} keyboardShouldPersistTaps="handled">
        <View style={styles.heroCard}>
          <View style={styles.heroOrb} />
          <Text style={styles.heroKicker}>SHARE TO DOWNLOAD</Text>
          <Text style={styles.heroTitle}>把链接交给我，剩下的自动完成。</Text>
          <Text style={styles.heroDescription}>
            支持抖音、哔哩哔哩、X 和 YouTube。直接从其他 App 分享，或把完整分享文案粘贴到这里。
          </Text>
        </View>

        <View style={styles.inputCard}>
          <Text style={styles.sectionLabel}>分享文案 / 链接</Text>
          <UiHost style={styles.nativeInputHost} colorScheme="light" seedColor="#7C6CFF">
            <UiTextInput
              value={nativeInputState}
              onChangeText={onChangeInput}
              placeholder={EMPTY_TEXT}
              placeholderTextColor="#9BA3B5"
              multiline
              rows={5}
              autoCapitalize="none"
              autoCorrect={false}
              textStyle={{ color: '#171A28', fontSize: 15, lineHeight: 23 }}
            />
          </UiHost>
          <View style={styles.inputFooter}>
            <Text style={styles.detectedText}>{links.length > 0 ? `识别到 ${links.length} 个链接` : '等待识别链接'}</Text>
            <UiHost matchContents colorScheme="light" seedColor="#7C6CFF">
              <UiButton
                label={isSubmitting ? '处理中…' : '开始下载'}
                onPress={onSubmit}
                disabled={isSubmitting}
                style={styles.nativePrimaryButton}
              />
            </UiHost>
          </View>
        </View>

        {links.length > 0 && (
          <View style={styles.linkList}>
            {links.map((link) => (
              <View key={link.url} style={styles.linkRow}>
                <View style={[styles.platformMark, { backgroundColor: getPlatformColor(link.platform) }]} />
                <View style={styles.linkCopy}>
                  <Text style={styles.linkPlatform}>{getPlatformLabel(link.platform)}</Text>
                  <Text style={styles.linkUrl} numberOfLines={1}>{link.url}</Text>
                </View>
                <Text style={styles.checkmark}>✓</Text>
              </View>
            ))}
          </View>
        )}

        {notice && <Text style={styles.notice}>{notice}</Text>}

        <UiHost style={styles.secondaryButtonHost} colorScheme="light" seedColor="#7C6CFF">
          <UiButton label="查看下载任务  →" variant="outlined" onPress={onShowTasks} style={styles.nativeSecondaryButton} />
        </UiHost>

        <View style={styles.tipCard}>
          <Text style={styles.tipIcon}>✦</Text>
          <View style={styles.tipCopy}>
            <Text style={styles.tipTitle}>小提示</Text>
            <Text style={styles.tipText}>分享内容里包含说明文字也没关系，MediaSaver 会自动找出支持的平台链接。</Text>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function TasksScreen({
  activeTasks,
  completedTasks,
  onCancel,
  onRetry,
  onRefresh,
}: {
  activeTasks: DownloadTask[];
  completedTasks: DownloadTask[];
  onCancel: (task: DownloadTask) => void;
  onRetry: (task: DownloadTask) => void;
  onRefresh: () => void;
}) {
  return (
    <FlatList
      data={[...activeTasks, ...completedTasks]}
      keyExtractor={(item) => item.id}
      onRefresh={onRefresh}
      refreshing={false}
      contentContainerStyle={styles.taskList}
      ListHeaderComponent={<View><Text style={styles.pageTitle}>下载任务</Text><Text style={styles.pageSubtitle}>本地队列实时更新，完成后文件出现在 Download/MediaSaver</Text></View>}
      ListEmptyComponent={<EmptyTasks />}
      renderItem={({ item }) => <TaskCard task={item} onCancel={onCancel} onRetry={onRetry} />}
      ItemSeparatorComponent={() => <View style={styles.taskSeparator} />}
    />
  );
}

function TaskCard({ task, onCancel, onRetry }: { task: DownloadTask; onCancel: (task: DownloadTask) => void; onRetry: (task: DownloadTask) => void }) {
  const isActive = ['queued', 'resolving', 'downloading', 'merging', 'publishing'].includes(task.status);
  const isFailed = task.status === 'failed';
  const statusText = getTaskStatusText(task.status);

  return (
    <View style={styles.taskCard}>
      <View style={styles.taskTopRow}>
        <View style={[styles.platformPill, { borderColor: getPlatformColor(task.platform) }]}>
          <View style={[styles.platformTinyDot, { backgroundColor: getPlatformColor(task.platform) }]} />
          <Text style={styles.platformPillText}>{getPlatformLabel(task.platform)}</Text>
        </View>
        <Text style={[styles.taskStatus, isFailed && styles.errorText]}>{statusText}</Text>
      </View>
      <Text style={styles.taskTitle} numberOfLines={2}>{task.title ?? task.url}</Text>
      <UiHost style={styles.progressHost} colorScheme="light" seedColor="#7C6CFF">
        <LinearProgressIndicator progress={task.progress} color="#7C6CFF" trackColor="#ECEEF4" modifiers={[fillMaxWidth()]} />
      </UiHost>
      <View style={styles.taskBottomRow}>
        <Text style={styles.progressText}>{Math.round(task.progress * 100)}%{task.mediaTotal ? ` · ${task.mediaCompleted}/${task.mediaTotal}` : ''}</Text>
        {isActive && <Pressable onPress={() => onCancel(task)}><Text style={styles.taskAction}>取消</Text></Pressable>}
        {isFailed && <Pressable onPress={() => onRetry(task)}><Text style={styles.taskAction}>重试</Text></Pressable>}
      </View>
      {task.errorMessage && <Text style={styles.taskError}>{task.errorMessage}</Text>}
    </View>
  );
}

function SettingsScreen({ includeThumbnail, nativeReady, onChangeThumbnail }: { includeThumbnail: boolean; nativeReady: boolean; onChangeThumbnail: (value: boolean) => void }) {
  return (
    <ScrollView contentContainerStyle={styles.settingsContent}>
      <Text style={styles.pageTitle}>设置</Text>
      <Text style={styles.pageSubtitle}>MediaSaver 的下载偏好与运行状态</Text>

      <View style={styles.settingsGroup}>
        <Text style={styles.groupLabel}>下载偏好</Text>
        <View style={styles.settingRow}>
          <View style={styles.settingCopy}><Text style={styles.settingTitle}>默认画质</Text><Text style={styles.settingDescription}>最高 1080p，优先兼容 MP4</Text></View>
          <Text style={styles.settingValue}>1080p</Text>
        </View>
        <View style={styles.settingRow}>
          <View style={styles.settingCopy}><Text style={styles.settingTitle}>同时保存视频封面</Text><Text style={styles.settingDescription}>图片帖按公开页面可见图片保存</Text></View>
          <UiHost matchContents colorScheme="light" seedColor="#7C6CFF">
            <UiSwitch value={includeThumbnail} onValueChange={onChangeThumbnail} />
          </UiHost>
        </View>
        <View style={styles.settingRow}>
          <View style={styles.settingCopy}><Text style={styles.settingTitle}>保存位置</Text><Text style={styles.settingDescription}>Android 公共下载目录</Text></View>
          <Text style={styles.settingValueSmall}>Download/MediaSaver</Text>
        </View>
      </View>

      <View style={styles.settingsGroup}>
        <Text style={styles.groupLabel}>运行状态</Text>
        <View style={styles.environmentRow}>
          <View style={[styles.statusDot, nativeReady ? styles.statusOnline : styles.statusOffline]} />
          <View style={styles.settingCopy}>
            <Text style={styles.settingTitle}>{nativeReady ? '本地下载核心已连接' : '等待 Development Build'}</Text>
            <Text style={styles.settingDescription}>{nativeReady ? '可使用系统分享入口和本地下载队列' : 'Expo Go 只能预览界面，不能执行下载'}</Text>
          </View>
        </View>
      </View>

      <View style={styles.aboutCard}>
        <Text style={styles.aboutTitle}>MediaSaver</Text>
        <Text style={styles.aboutText}>Android 10+ · 本地解析 · 公开内容</Text>
        <Text style={styles.aboutText}>内置 yt-dlp 与 FFmpeg，解析器需要手动更新。</Text>
      </View>
    </ScrollView>
  );
}

function EmptyTasks() {
  return <View style={styles.emptyState}><Text style={styles.emptyIcon}>↓</Text><Text style={styles.emptyTitle}>还没有下载任务</Text><Text style={styles.emptyText}>从其他 App 分享链接，或回到首页粘贴链接。</Text></View>;
}

function TabButton({ label, icon, active, onPress, badge }: { label: string; icon: string; active: boolean; onPress: () => void; badge?: number }) {
  return <Pressable style={styles.tabButton} onPress={onPress}><View><Text style={[styles.tabIcon, active && styles.tabIconActive]}>{icon}</Text>{badge ? <View style={styles.badge}><Text style={styles.badgeText}>{badge > 9 ? '9+' : badge}</Text></View> : null}</View><Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{label}</Text></Pressable>;
}

function getTaskStatusText(status: DownloadTask['status']): string {
  switch (status) {
    case 'queued': return '排队中';
    case 'resolving': return '解析中';
    case 'downloading': return '下载中';
    case 'merging': return '合并中';
    case 'publishing': return '保存中';
    case 'completed': return '已完成';
    case 'partial': return '部分完成';
    case 'failed': return '失败';
    case 'canceled': return '已取消';
  }
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F5F6FA' },
  appShell: { flex: 1, backgroundColor: '#F5F6FA' },
  flex: { flex: 1 },
  header: { height: 86, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  eyebrow: { color: '#7C6CFF', fontSize: 11, fontWeight: '800', letterSpacing: 2.4 },
  title: { color: '#171A28', fontSize: 25, fontWeight: '800', marginTop: 3 },
  statusDot: { width: 11, height: 11, borderRadius: 6 },
  statusOnline: { backgroundColor: '#37C98B' },
  statusOffline: { backgroundColor: '#F0A43B' },
  content: { flex: 1 },
  homeContent: { padding: 18, paddingBottom: 30 },
  heroCard: { minHeight: 215, borderRadius: 28, padding: 24, overflow: 'hidden', backgroundColor: '#211D49', position: 'relative' },
  heroOrb: { position: 'absolute', width: 220, height: 220, borderRadius: 110, backgroundColor: '#5548BE', right: -75, top: -90, opacity: 0.65 },
  heroKicker: { color: '#B9B2FF', fontSize: 11, fontWeight: '800', letterSpacing: 1.8 },
  heroTitle: { color: '#FFFFFF', fontSize: 28, lineHeight: 35, fontWeight: '800', marginTop: 20, maxWidth: 290 },
  heroDescription: { color: '#D2CEFF', fontSize: 13, lineHeight: 20, marginTop: 12, maxWidth: 320 },
  inputCard: { marginTop: 16, borderRadius: 22, backgroundColor: '#FFFFFF', padding: 16, shadowColor: '#20243A', shadowOpacity: 0.07, shadowRadius: 18, shadowOffset: { width: 0, height: 6 }, elevation: 2 },
  sectionLabel: { color: '#42485C', fontSize: 13, fontWeight: '700' },
  nativeInputHost: { minHeight: 122, marginTop: 10 },
  inputFooter: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#ECEEF4', paddingTop: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  detectedText: { color: '#8991A6', fontSize: 12 },
  nativePrimaryButton: { backgroundColor: '#7C6CFF', borderRadius: 13, height: 42, paddingHorizontal: 16 },
  linkList: { marginTop: 12, backgroundColor: '#FFFFFF', borderRadius: 18, paddingHorizontal: 14 },
  linkRow: { minHeight: 62, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#ECEEF4' },
  platformMark: { width: 9, height: 34, borderRadius: 5, marginRight: 12 },
  linkCopy: { flex: 1 },
  linkPlatform: { color: '#2B3042', fontSize: 13, fontWeight: '800' },
  linkUrl: { color: '#9098AA', fontSize: 11, marginTop: 3 },
  checkmark: { color: '#37C98B', fontSize: 20, marginLeft: 10 },
  notice: { color: '#C27517', backgroundColor: '#FFF4DE', borderRadius: 12, padding: 12, marginTop: 12, fontSize: 12, lineHeight: 18 },
  secondaryButtonHost: { marginTop: 16, minHeight: 54 },
  nativeSecondaryButton: { backgroundColor: '#ECEBFF', borderColor: '#ECEBFF', borderRadius: 17, height: 54 },
  tipCard: { marginTop: 14, padding: 15, borderRadius: 18, backgroundColor: '#FFFFFF', flexDirection: 'row' },
  tipIcon: { color: '#F0A43B', fontSize: 21, marginRight: 11 },
  tipCopy: { flex: 1 },
  tipTitle: { color: '#2B3042', fontWeight: '800', fontSize: 13 },
  tipText: { color: '#8991A6', fontSize: 12, lineHeight: 18, marginTop: 3 },
  tabBar: { height: 76, backgroundColor: '#FFFFFF', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E6E8F0', flexDirection: 'row', justifyContent: 'space-around', paddingTop: 8 },
  tabButton: { width: 76, alignItems: 'center' },
  tabIcon: { color: '#A4AABC', fontSize: 22, lineHeight: 27, textAlign: 'center' },
  tabIconActive: { color: '#7C6CFF' },
  tabLabel: { color: '#A4AABC', fontSize: 11, marginTop: 3, fontWeight: '700' },
  tabLabelActive: { color: '#7C6CFF' },
  badge: { position: 'absolute', right: -13, top: -3, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, backgroundColor: '#FF6E6E', alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#FFFFFF', fontSize: 9, fontWeight: '800' },
  taskList: { padding: 18, paddingBottom: 30, flexGrow: 1 },
  pageTitle: { color: '#171A28', fontSize: 26, fontWeight: '800' },
  pageSubtitle: { color: '#8991A6', fontSize: 12, lineHeight: 18, marginTop: 5, marginBottom: 16 },
  taskCard: { backgroundColor: '#FFFFFF', borderRadius: 19, padding: 15 },
  taskTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  platformPill: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5, flexDirection: 'row', alignItems: 'center' },
  platformTinyDot: { width: 6, height: 6, borderRadius: 3, marginRight: 6 },
  platformPillText: { color: '#51576B', fontSize: 11, fontWeight: '800' },
  taskStatus: { color: '#8991A6', fontSize: 11, fontWeight: '700' },
  errorText: { color: '#E05D65' },
  taskTitle: { color: '#2B3042', fontSize: 14, lineHeight: 20, fontWeight: '700', marginTop: 13 },
  progressHost: { height: 7, marginTop: 14 },
  taskBottomRow: { flexDirection: 'row', alignItems: 'center', marginTop: 10 },
  progressText: { color: '#99A0B2', fontSize: 11, flex: 1 },
  taskAction: { color: '#6A5BE4', fontSize: 12, fontWeight: '800', paddingLeft: 16 },
  taskError: { color: '#E05D65', fontSize: 11, lineHeight: 17, marginTop: 8 },
  taskSeparator: { height: 10 },
  emptyState: { alignItems: 'center', justifyContent: 'center', paddingTop: 95 },
  emptyIcon: { color: '#B8B2FF', fontSize: 50, fontWeight: '200' },
  emptyTitle: { color: '#42485C', fontSize: 16, fontWeight: '800', marginTop: 13 },
  emptyText: { color: '#8991A6', fontSize: 12, marginTop: 6 },
  settingsContent: { padding: 18, paddingBottom: 30 },
  settingsGroup: { marginTop: 20, backgroundColor: '#FFFFFF', borderRadius: 19, paddingHorizontal: 16 },
  groupLabel: { color: '#7C6CFF', fontSize: 11, fontWeight: '800', letterSpacing: 1.3, paddingTop: 16, paddingBottom: 5 },
  settingRow: { minHeight: 65, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#ECEEF4', flexDirection: 'row', alignItems: 'center' },
  settingCopy: { flex: 1 },
  settingTitle: { color: '#2B3042', fontSize: 13, fontWeight: '800' },
  settingDescription: { color: '#99A0B2', fontSize: 11, marginTop: 4 },
  settingValue: { color: '#7C6CFF', fontSize: 12, fontWeight: '800' },
  settingValueSmall: { color: '#8991A6', fontSize: 10, fontWeight: '700' },
  environmentRow: { minHeight: 75, flexDirection: 'row', alignItems: 'center' },
  aboutCard: { marginTop: 20, backgroundColor: '#211D49', borderRadius: 19, padding: 17 },
  aboutTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  aboutText: { color: '#B9B2FF', fontSize: 11, marginTop: 6 },
});
