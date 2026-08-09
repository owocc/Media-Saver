import { StatusBar } from 'expo-status-bar';
import * as Clipboard from 'expo-clipboard';
import { BlurTargetView, BlurView } from 'expo-blur';
import { useShareIntent } from 'expo-share-intent';
import {
  Host as ComposeHost,
  Icon as ComposeIcon,
  LinearProgressIndicator,
  OutlinedButton,
  TextField as ComposeTextField,
  OutlinedTextField,
  Shape,
  Switch as ComposeSwitch,
  Text as ComposeText,
  useMaterialColors,
  useNativeState,
  Button as ComposeButton,
} from '@expo/ui/jetpack-compose';
import { fillMaxWidth } from '@expo/ui/jetpack-compose/modifiers';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  FlatList,
  Image,
  KeyboardAvoidingView,
  Alert,
  Linking,
  Modal,
  StatusBar as RNStatusBar,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from 'react-native';
import { WebView } from 'react-native-webview';

import {
  cancelDownload,
  captureXWebViewCookies,
  clearXCookies,
  cleanupTasks,
  enqueueDownload,
  getSettings,
  isNativeDownloaderAvailable,
  listTasks,
  retryDownload,
  saveSettings,
  subscribeToTasks,
} from './src/download-service';
import {
  extractSupportedLinks,
  getPlatformColor,
  getPlatformLabel,
} from './src/link-parser';
import {
  createMaterialTheme,
  materialTheme as fallbackTheme,
  nativeHostProps,
  shapes,
  spacing,
  type AppTheme,
} from './src/material-theme';
import type { DownloadTask, ExtractedLink, MediaSaverSettings, SupportedPlatform } from './src/types';

type Tab = 'home' | 'tasks' | 'settings';

const EMPTY_TEXT = '粘贴分享文案或链接';

const ICONS = {
  home: require('./assets/icons/home.xml') as number,
  list: require('./assets/icons/list.xml') as number,
  settings: require('./assets/icons/settings.xml') as number,
  download: require('./assets/icons/download.xml') as number,
  link: require('./assets/icons/link.xml') as number,
  checkCircle: require('./assets/icons/check_circle.xml') as number,
  refresh: require('./assets/icons/refresh.xml') as number,
  folder: require('./assets/icons/folder.xml') as number,
  info: require('./assets/icons/info.xml') as number,
  error: require('./assets/icons/error.xml') as number,
};

const ACTIVE_TASK_STATUSES: DownloadTask['status'][] = [
  'queued',
  'resolving',
  'downloading',
  'merging',
  'publishing',
];

let theme: AppTheme = fallbackTheme;
let styles = createStyles(theme);
let settingsSwitchColors = getSettingsSwitchColors(theme);

type CleanupRequest = {
  kind: 'failed' | 'downloaded' | 'single';
  taskIds: string[];
};

type SettingDetail = {
  title: string;
  description: string;
  value?: string;
};

type DetailRequest =
  | { kind: 'task'; task: DownloadTask }
  | { kind: 'setting'; detail: SettingDetail };

export default function App() {
  const systemColorScheme = useColorScheme();
  const materialColors = useMaterialColors({ colorScheme: systemColorScheme });
  const dynamicTheme = useMemo(
    () => createMaterialTheme(materialColors, systemColorScheme === 'dark'),
    [materialColors, systemColorScheme],
  );
  theme = dynamicTheme;
  const dynamicStyles = useMemo(() => createStyles(dynamicTheme), [dynamicTheme]);
  const dynamicSettingsSwitchColors = useMemo(
    () => getSettingsSwitchColors(dynamicTheme),
    [dynamicTheme],
  );
  styles = dynamicStyles;
  settingsSwitchColors = dynamicSettingsSwitchColors;

  const [activeTab, setActiveTab] = useState<Tab>('home');
  const [input, setInput] = useState('');
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [includeThumbnail, setIncludeThumbnail] = useState(false);
  const [deleteFilesByDefault, setDeleteFilesByDefault] = useState(false);
  const [deleteTasksByDefault, setDeleteTasksByDefault] = useState(false);
  const [useSystemVpn, setUseSystemVpn] = useState(true);
  const [proxyEnabled, setProxyEnabled] = useState(false);
  const [proxyUrl, setProxyUrl] = useState('');
  const [xCookiesConfigured, setXCookiesConfigured] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [helpVisible, setHelpVisible] = useState(false);
  const [xLoginVisible, setXLoginVisible] = useState(false);
  const [isCapturingXCookies, setIsCapturingXCookies] = useState(false);
  const [cleanupRequest, setCleanupRequest] = useState<CleanupRequest | null>(null);
  const [detailRequest, setDetailRequest] = useState<DetailRequest | null>(null);
  const [taskMenuTask, setTaskMenuTask] = useState<DownloadTask | null>(null);
  const processedShareRef = useRef<string | null>(null);
  const blurTargetRef = useRef<View | null>(null);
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

  useEffect(() => {
    let mounted = true;
    void getSettings()
      .then((settings) => {
        if (!mounted) return;
        setIncludeThumbnail(settings.includeThumbnail);
        setDeleteFilesByDefault(settings.deleteFilesByDefault);
        setDeleteTasksByDefault(settings.deleteTasksByDefault);
        setUseSystemVpn(settings.useSystemVpn);
        setProxyEnabled(settings.proxyEnabled);
        setProxyUrl(settings.proxyUrl);
        setXCookiesConfigured(settings.xCookiesConfigured);
      })
      .catch(() => {
        if (mounted) setNotice('读取设置失败，将使用默认配置');
      });

    return () => {
      mounted = false;
    };
  }, []);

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

  const activeTasks = useMemo(() => tasks.filter((task) => ACTIVE_TASK_STATUSES.includes(task.status)), [tasks]);

  const failedTasks = useMemo(() => tasks.filter((task) => task.status === 'failed'), [tasks]);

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

  const handleDeleteTask = async (task: DownloadTask) => {
    setTaskMenuTask(null);

    if (ACTIVE_TASK_STATUSES.includes(task.status)) {
      try {
        await cancelDownload(task.id);
      } catch {
        setNotice('取消任务失败，暂时无法删除');
        return;
      }
    }

    setCleanupRequest({ kind: task.status === 'failed' ? 'failed' : 'single', taskIds: [task.id] });
  };

  const handleRetryAllFailed = async () => {
    if (failedTasks.length === 0) return;

    setNotice(null);
    try {
      await Promise.all(failedTasks.map((task) => retryDownload(task.id)));
      setNotice(`已重新加入 ${failedTasks.length} 个失败任务`);
    } catch {
      setNotice('批量重试失败，请稍后重试');
    }
  };

  const handleCleanupConfirm = async (deleteFiles: boolean, deleteRecords: boolean) => {
    if (!cleanupRequest) return;
    if (!deleteFiles && !deleteRecords) {
      setNotice('请至少选择删除文件或任务记录');
      return;
    }

    setIsCleaning(true);
    try {
      const count = await cleanupTasks(cleanupRequest.taskIds, deleteFiles, deleteRecords);
      await refreshTasks();
      setCleanupRequest(null);
      setNotice(
        deleteFiles && deleteRecords
          ? `已清理 ${count} 个任务及其文件`
          : deleteFiles
            ? `已删除 ${count} 个任务的下载文件`
            : `已清理 ${count} 条任务记录`,
      );
    } catch {
      setNotice('清理任务失败，请稍后重试');
    } finally {
      setIsCleaning(false);
    }
  };

  const handleSettingsChange = async (patch: Partial<MediaSaverSettings>) => {
    if (patch.includeThumbnail !== undefined) setIncludeThumbnail(patch.includeThumbnail);
    if (patch.deleteFilesByDefault !== undefined) setDeleteFilesByDefault(patch.deleteFilesByDefault);
    if (patch.deleteTasksByDefault !== undefined) setDeleteTasksByDefault(patch.deleteTasksByDefault);
    if (patch.useSystemVpn !== undefined) setUseSystemVpn(patch.useSystemVpn);
    if (patch.proxyEnabled !== undefined) setProxyEnabled(patch.proxyEnabled);
    if (patch.proxyUrl !== undefined) setProxyUrl(patch.proxyUrl);

    try {
      await saveSettings(patch);
    } catch {
      setNotice('保存设置失败');
    }
  };

  const handleReadClipboard = async () => {
    try {
      const clipboardText = await Clipboard.getStringAsync();
      if (!clipboardText.trim()) {
        setNotice('剪贴板没有可读取的内容');
        return;
      }
      setInput(clipboardText);
      setNotice(null);
    } catch {
      setNotice('读取剪贴板失败');
    }
  };

  const handleOpenXLogin = () => {
    if (!nativeReady) {
      setNotice('当前运行环境没有原生下载模块，无法打开 X 登录');
      return;
    }

    setXLoginVisible(true);
  };

  const handleCompleteXLogin = async () => {
    setIsCapturingXCookies(true);
    try {
      await captureXWebViewCookies();
      setXCookiesConfigured(true);
      setXLoginVisible(false);
      setNotice('X 登录会话已保存，之后可尝试下载需要登录的内容');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '未找到有效的 X 登录会话');
    } finally {
      setIsCapturingXCookies(false);
    }
  };

  const handleClearXCookies = async () => {
    try {
      await clearXCookies();
      setXCookiesConfigured(false);
      setNotice('X 登录会话已清除');
    } catch {
      setNotice('清除 X 登录会话失败');
    }
  };

  const handleOpenOriginalUrl = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('无法打开链接', '请检查设备上的浏览器或链接是否有效。');
    }
  };

  return (
    <View style={styles.safeArea}>
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />
      <View style={styles.appShell}>
        <BlurTargetView ref={blurTargetRef} style={styles.content}>
          {activeTab === 'home' && (
            <HomeScreen
              input={input}
              isSubmitting={isSubmitting}
              notice={notice}
              onChangeInput={setInput}
              onSubmit={handlePaste}
              onReadClipboard={handleReadClipboard}
            />
          )}
          {activeTab === 'tasks' && (
            <TasksScreen
              activeTasks={activeTasks}
              failedTasks={failedTasks}
              completedTasks={completedTasks}
              onCancel={handleCancel}
              onRetry={handleRetry}
              onRetryAllFailed={handleRetryAllFailed}
              onDeleteFailed={() => setCleanupRequest({ kind: 'failed', taskIds: failedTasks.map((task) => task.id) })}
              onDeleteDownloaded={() => setCleanupRequest({ kind: 'downloaded', taskIds: completedTasks.map((task) => task.id) })}
              onShowDetails={(task) => setDetailRequest({ kind: 'task', task })}
              onShowMenu={setTaskMenuTask}
              onOpenUrl={handleOpenOriginalUrl}
              onRefresh={refreshTasks}
            />
          )}
          {activeTab === 'settings' && (
            <SettingsScreen
              includeThumbnail={includeThumbnail}
              deleteFilesByDefault={deleteFilesByDefault}
              deleteTasksByDefault={deleteTasksByDefault}
              useSystemVpn={useSystemVpn}
              proxyEnabled={proxyEnabled}
              proxyUrl={proxyUrl}
              xCookiesConfigured={xCookiesConfigured}
              nativeReady={nativeReady}
              onChangeSettings={handleSettingsChange}
              onOpenXLogin={handleOpenXLogin}
              onClearXCookies={handleClearXCookies}
              onShowDetails={(detail) => setDetailRequest({ kind: 'setting', detail })}
              onShowHelp={() => setHelpVisible(true)}
            />
          )}
        </BlurTargetView>

        <AppNavigationBar
          activeTab={activeTab}
          activeTaskCount={activeTasks.length + failedTasks.length}
          onChangeTab={setActiveTab}
          blurTarget={blurTargetRef}
        />
      </View>

      <XLoginDialog
        visible={xLoginVisible}
        isSaving={isCapturingXCookies}
        onClose={() => setXLoginVisible(false)}
        onComplete={handleCompleteXLogin}
      />
      <HelpDialog visible={helpVisible} onClose={() => setHelpVisible(false)} />
      <DetailsDialog request={detailRequest} onClose={() => setDetailRequest(null)} onOpenUrl={handleOpenOriginalUrl} />
      <TaskActionSheet
        task={taskMenuTask}
        onClose={() => setTaskMenuTask(null)}
        onShowDetails={(task) => {
          setTaskMenuTask(null);
          setDetailRequest({ kind: 'task', task });
        }}
        onOpenUrl={handleOpenOriginalUrl}
        onCancel={handleCancel}
        onRetry={handleRetry}
        onDelete={handleDeleteTask}
      />
      <CleanupDialog
        request={cleanupRequest}
        deleteFilesByDefault={deleteFilesByDefault}
        deleteTasksByDefault={deleteTasksByDefault}
        isCleaning={isCleaning}
        onClose={() => setCleanupRequest(null)}
        onConfirm={handleCleanupConfirm}
      />
    </View>
  );
}

function HomeScreen({
  input,
  isSubmitting,
  notice,
  onChangeInput,
  onSubmit,
  onReadClipboard,
}: {
  input: string;
  isSubmitting: boolean;
  notice: string | null;
  onChangeInput: (value: string) => void;
  onSubmit: () => void;
  onReadClipboard: () => void;
}) {
  const nativeInputState = useNativeState(input);

  useEffect(() => {
    if (nativeInputState.value !== input) {
      nativeInputState.value = input;
    }
  }, [input, nativeInputState]);

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView contentContainerStyle={styles.centeredHomeContent} keyboardShouldPersistTaps="handled">
        <View style={styles.centeredHomeColumn}>
          <Image
            source={require('./assets/mediasaver-wordmark-sticker.png')}
            style={styles.homeWordmark}
            resizeMode="contain"
            accessibilityLabel="MediaSaver"
          />

          <View style={styles.minimalInputBlock}>
            <ComposeHost {...nativeHostProps} style={styles.filledTextFieldHost}>
              <ComposeTextField
                value={nativeInputState}
                onValueChange={onChangeInput}
                singleLine
                shape={Shape.Pill({})}
                keyboardOptions={{
                  capitalization: 'none',
                  autoCorrectEnabled: false,
                  keyboardType: 'text',
                  imeAction: 'done',
                }}
                textStyle={{ fontSize: 16, lineHeight: 24, color: theme.onSurface }}
                colors={{
                  focusedTextColor: theme.onSurface,
                  unfocusedTextColor: theme.onSurface,
                  focusedContainerColor: theme.surfaceContainerHigh,
                  unfocusedContainerColor: theme.surfaceContainerHigh,
                  focusedIndicatorColor: theme.surfaceContainerHigh,
                  unfocusedIndicatorColor: theme.surfaceContainerHigh,
                  disabledIndicatorColor: theme.surfaceContainerHigh,
                  errorIndicatorColor: theme.surfaceContainerHigh,
                  focusedLabelColor: theme.primary,
                  unfocusedLabelColor: theme.onSurfaceVariant,
                  focusedPlaceholderColor: theme.onSurfaceVariant,
                  unfocusedPlaceholderColor: theme.onSurfaceVariant,
                }}
              >
                <ComposeTextField.Placeholder>
                  <ComposeText color={theme.onSurfaceVariant} style={{ typography: 'bodyLarge' }}>
                    {EMPTY_TEXT}
                  </ComposeText>
                </ComposeTextField.Placeholder>
              </ComposeTextField>
            </ComposeHost>

            <View style={styles.minimalActionsRow}>
              <ClipboardButton onPress={onReadClipboard} fullWidth />
              <PrimaryButton
                label={isSubmitting ? '正在加入…' : '开始下载'}
                icon={ICONS.download}
                onPress={onSubmit}
                disabled={isSubmitting}
                compact
                inline
              />
            </View>
          </View>

          {notice && <InlineNotice message={notice} />}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function TasksScreen({
  activeTasks,
  failedTasks,
  completedTasks,
  onCancel,
  onRetry,
  onRetryAllFailed,
  onDeleteFailed,
  onDeleteDownloaded,
  onShowDetails,
  onShowMenu,
  onOpenUrl,
  onRefresh,
}: {
  activeTasks: DownloadTask[];
  failedTasks: DownloadTask[];
  completedTasks: DownloadTask[];
  onCancel: (task: DownloadTask) => void;
  onRetry: (task: DownloadTask) => void;
  onRetryAllFailed: () => void;
  onDeleteFailed: () => void;
  onDeleteDownloaded: () => void;
  onShowDetails: (task: DownloadTask) => void;
  onShowMenu: (task: DownloadTask) => void;
  onOpenUrl: (url: string) => void;
  onRefresh: () => void;
}) {
  const taskData = [...activeTasks, ...failedTasks, ...completedTasks];

  return (
    <FlatList
      data={taskData}
      keyExtractor={(item) => item.id}
      onRefresh={onRefresh}
      refreshing={false}
      contentContainerStyle={styles.taskList}
      ListHeaderComponent={(
        <View>
          <View style={styles.pageHeader}>
            <View style={styles.pageHeaderCopy}>
              <Text style={styles.pageTitle}>下载任务</Text>
              <Text style={styles.pageSubtitle}>本地队列实时更新，完成后文件出现在 Download/MediaSaver</Text>
            </View>
            <View style={styles.taskCountContainer}>
              <Text style={styles.taskCount}>{activeTasks.length}</Text>
              <Text style={styles.taskCountLabel}>进行中</Text>
            </View>
          </View>

          {(failedTasks.length > 0 || completedTasks.length > 0) && (
            <View style={styles.taskActionsRow}>
              {failedTasks.length > 0 && (
                <>
                  <TaskBulkAction icon={ICONS.refresh} label={`重试失败 · ${failedTasks.length}`} onPress={onRetryAllFailed} />
                  <TaskBulkAction icon={ICONS.error} label={`清理失败 · ${failedTasks.length}`} onPress={onDeleteFailed} />
                </>
              )}
              {completedTasks.length > 0 && (
                <TaskBulkAction icon={ICONS.checkCircle} label={`清理已下载 · ${completedTasks.length}`} onPress={onDeleteDownloaded} />
              )}
            </View>
          )}
        </View>
      )}
      ListEmptyComponent={<EmptyTasks />}
      renderItem={({ item }) => (
        <TaskCard
          task={item}
          onCancel={onCancel}
          onRetry={onRetry}
          onShowDetails={onShowDetails}
          onShowMenu={onShowMenu}
          onOpenUrl={onOpenUrl}
        />
      )}
      ItemSeparatorComponent={() => <View style={styles.taskSeparator} />}
    />
  );
}

function TaskBulkAction({
  icon,
  label,
  onPress,
}: {
  icon: number;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.taskBulkAction, pressed && styles.pressedState]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <NativeIcon source={icon} tint={theme.primary} />
      <Text style={styles.taskBulkActionText}>{label}</Text>
    </Pressable>
  );
}

function TaskCard({
  task,
  onCancel,
  onRetry,
  onShowDetails,
  onShowMenu,
  onOpenUrl,
}: {
  task: DownloadTask;
  onCancel: (task: DownloadTask) => void;
  onRetry: (task: DownloadTask) => void;
  onShowDetails: (task: DownloadTask) => void;
  onShowMenu: (task: DownloadTask) => void;
  onOpenUrl: (url: string) => void;
}) {
  const isActive = ['queued', 'resolving', 'downloading', 'merging', 'publishing'].includes(task.status);
  const isFailed = task.status === 'failed';
  const isCompleted = ['completed', 'partial'].includes(task.status);
  const statusText = getTaskStatusText(task.status);

  return (
    <Pressable
      onPress={() => onShowDetails(task)}
      onLongPress={() => onShowMenu(task)}
      delayLongPress={450}
      style={({ pressed }) => [
        styles.taskCard,
        isFailed && styles.taskCardFailed,
        isCompleted && styles.taskCardCompleted,
        pressed && styles.pressedState,
      ]}
      accessibilityLabel={task.title ?? task.url}
      accessibilityHint="点击查看详情，长按打开操作菜单"
    >
      <View style={styles.taskTopRow}>
        <PlatformChip platform={task.platform} />
        <View style={styles.taskStatusContainer}>
          {isCompleted && <NativeIcon source={ICONS.checkCircle} tint={theme.success} />}
          <Text style={[styles.taskStatus, isFailed && styles.errorText, isCompleted && styles.successText]}>{statusText}</Text>
        </View>
      </View>

      {task.title && <Text style={styles.taskTitle} numberOfLines={1} ellipsizeMode="tail">{task.title}</Text>}
      <Pressable
        onPress={() => onOpenUrl(task.url)}
        style={({ pressed }) => [styles.taskUrlButton, pressed && styles.pressedState]}
        accessibilityRole="link"
        accessibilityLabel="打开原始链接"
      >
        <Text style={task.title ? styles.taskUrl : styles.taskTitle} numberOfLines={1} ellipsizeMode="tail">
          {task.url}
        </Text>
      </Pressable>

      <View style={styles.progressHost}>
        <ComposeHost {...nativeHostProps} style={styles.progressComposeHost}>
          <LinearProgressIndicator
            progress={task.progress}
            color={isFailed ? theme.error : isCompleted ? theme.success : theme.primary}
            trackColor={theme.surfaceVariant}
            modifiers={[fillMaxWidth()]}
          />
        </ComposeHost>
      </View>

      <View style={styles.taskBottomRow}>
        <Text style={styles.progressText}>
          {Math.round(task.progress * 100)}%{task.mediaTotal ? ` · ${task.mediaCompleted}/${task.mediaTotal}` : ''}
        </Text>
        {isActive && (
          <Pressable
            onPress={() => onCancel(task)}
            style={styles.taskActionButton}
            accessibilityRole="button"
            accessibilityLabel="取消下载"
          >
            <Text style={styles.taskAction}>取消</Text>
          </Pressable>
        )}
        {isFailed && (
          <Pressable
            onPress={() => onRetry(task)}
            style={styles.taskActionButton}
            accessibilityRole="button"
            accessibilityLabel="重试下载"
          >
            <NativeIcon source={ICONS.refresh} tint={theme.primary} />
            <Text style={styles.taskAction}>重试</Text>
          </Pressable>
        )}
      </View>

      {task.errorMessage && (
        <View style={styles.taskErrorContainer}>
          <NativeIcon source={ICONS.error} tint={theme.error} />
          <Text style={styles.taskError}>{task.errorMessage}</Text>
        </View>
      )}
    </Pressable>
  );
}

function SettingsScreen({
  includeThumbnail,
  deleteFilesByDefault,
  deleteTasksByDefault,
  useSystemVpn,
  proxyEnabled,
  proxyUrl,
  xCookiesConfigured,
  nativeReady,
  onChangeSettings,
  onOpenXLogin,
  onClearXCookies,
  onShowDetails,
  onShowHelp,
}: {
  includeThumbnail: boolean;
  deleteFilesByDefault: boolean;
  deleteTasksByDefault: boolean;
  useSystemVpn: boolean;
  proxyEnabled: boolean;
  proxyUrl: string;
  xCookiesConfigured: boolean;
  nativeReady: boolean;
  onChangeSettings: (patch: Partial<MediaSaverSettings>) => void;
  onOpenXLogin: () => void;
  onClearXCookies: () => void;
  onShowDetails: (detail: SettingDetail) => void;
  onShowHelp: () => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.settingsContent}>
      <View style={styles.pageHeaderStandalone}>
        <Text style={styles.pageTitle}>设置</Text>
        <Text style={styles.pageSubtitle}>下载偏好、保存位置与运行状态</Text>
      </View>

      <Text style={styles.groupLabel}>下载偏好</Text>
      <View style={styles.settingsCard}>
        <SettingRow
          title="默认画质"
          description="最高 1080p，优先兼容 MP4"
          value="1080p"
          onLongPress={() => onShowDetails({ title: '默认画质', description: '最高 1080p，优先兼容 MP4', value: '1080p' })}
          trailing={<Text style={styles.settingValue}>1080p</Text>}
        />
        <SettingDivider />
        <SettingRow
          title="同时保存视频封面"
          description="图片帖按公开页面可见图片保存"
          value={includeThumbnail ? '已开启' : '已关闭'}
          onLongPress={() => onShowDetails({ title: '同时保存视频封面', description: '图片帖按公开页面可见图片保存', value: includeThumbnail ? '已开启' : '已关闭' })}
          trailing={(
            <ComposeHost {...nativeHostProps} matchContents style={styles.switchHost}>
              <ComposeSwitch
                value={includeThumbnail}
                onCheckedChange={(value) => onChangeSettings({ includeThumbnail: value })}
                colors={{
                  checkedThumbColor: theme.onPrimary,
                  checkedTrackColor: theme.primary,
                  checkedBorderColor: theme.primary,
                  uncheckedThumbColor: theme.outline,
                  uncheckedTrackColor: theme.surfaceContainerHighest,
                  uncheckedBorderColor: theme.outline,
                }}
              />
            </ComposeHost>
          )}
        />
        <SettingDivider />
        <SettingRow
          title="保存位置"
          description="Android 公共下载目录"
          value="Download/MediaSaver"
          onLongPress={() => onShowDetails({ title: '保存位置', description: 'Android 公共下载目录', value: 'Download/MediaSaver' })}
          trailing={<Text style={styles.settingValueSmall} numberOfLines={1} ellipsizeMode="tail">Download/MediaSaver</Text>}
        />
      </View>

      <Text style={styles.groupLabel}>任务清理</Text>
      <View style={styles.settingsCard}>
        <SettingRow
          title="清理时默认删除文件"
          description="确认清理已下载任务时，默认勾选公共下载文件"
          value={deleteFilesByDefault ? '已开启' : '已关闭'}
          onLongPress={() => onShowDetails({ title: '清理时默认删除文件', description: '确认清理已下载任务时，默认勾选公共下载文件', value: deleteFilesByDefault ? '已开启' : '已关闭' })}
          trailing={(
            <ComposeHost {...nativeHostProps} matchContents style={styles.switchHost}>
              <ComposeSwitch
                value={deleteFilesByDefault}
                onCheckedChange={(value) => onChangeSettings({ deleteFilesByDefault: value })}
                colors={{
                  checkedThumbColor: theme.onPrimary,
                  checkedTrackColor: theme.primary,
                  checkedBorderColor: theme.primary,
                  uncheckedThumbColor: theme.outline,
                  uncheckedTrackColor: theme.surfaceContainerHighest,
                  uncheckedBorderColor: theme.outline,
                }}
              />
            </ComposeHost>
          )}
        />
        <SettingDivider />
        <SettingRow
          title="清理时默认删除任务记录"
          description="确认清理已下载任务时，默认勾选任务记录"
          value={deleteTasksByDefault ? '已开启' : '已关闭'}
          onLongPress={() => onShowDetails({ title: '清理时默认删除任务记录', description: '确认清理已下载任务时，默认勾选任务记录', value: deleteTasksByDefault ? '已开启' : '已关闭' })}
          trailing={(
            <ComposeHost {...nativeHostProps} matchContents style={styles.switchHost}>
              <ComposeSwitch
                value={deleteTasksByDefault}
                onCheckedChange={(value) => onChangeSettings({ deleteTasksByDefault: value })}
                colors={{
                  checkedThumbColor: theme.onPrimary,
                  checkedTrackColor: theme.primary,
                  checkedBorderColor: theme.primary,
                  uncheckedThumbColor: theme.outline,
                  uncheckedTrackColor: theme.surfaceContainerHighest,
                  uncheckedBorderColor: theme.outline,
                }}
              />
            </ComposeHost>
          )}
        />
      </View>

      <Text style={styles.groupLabel}>网络访问</Text>
      <View style={styles.settingsCard}>
        <SettingRow
          title="下载服务使用系统 VPN"
          description={useSystemVpn ? '跟随本机 VPN 路由访问解析和下载服务' : '尝试绑定非 VPN 网络直连，可能受系统网络策略影响'}
          value={useSystemVpn ? '已开启' : '已关闭'}
          onLongPress={() => onShowDetails({ title: '下载服务使用系统 VPN', description: useSystemVpn ? '跟随本机 VPN 路由访问解析和下载服务' : '尝试绑定非 VPN 网络直连，可能受系统网络策略影响', value: useSystemVpn ? '已开启' : '已关闭' })}
          trailing={(
            <ComposeHost {...nativeHostProps} matchContents style={styles.switchHost}>
              <ComposeSwitch
                value={useSystemVpn}
                onCheckedChange={(value) => onChangeSettings({ useSystemVpn: value })}
                colors={settingsSwitchColors}
              />
            </ComposeHost>
          )}
        />
        <SettingDivider />
        <SettingRow
          title="手动代理"
          description="仅作用于下载服务，支持 HTTP 和 SOCKS5 代理"
          value={proxyEnabled ? proxyUrl || '已开启，尚未填写地址' : '已关闭'}
          onLongPress={() => onShowDetails({ title: '手动代理', description: '仅作用于下载服务，支持 HTTP 和 SOCKS5 代理', value: proxyEnabled ? proxyUrl || '已开启，尚未填写地址' : '已关闭' })}
          trailing={(
            <ComposeHost {...nativeHostProps} matchContents style={styles.switchHost}>
              <ComposeSwitch
                value={proxyEnabled}
                onCheckedChange={(value) => onChangeSettings({ proxyEnabled: value })}
                colors={settingsSwitchColors}
              />
            </ComposeHost>
          )}
        />
        <SettingDivider />
        <SettingRow
          title="X 登录会话"
          description={xCookiesConfigured ? '已登录，可访问需要登录的 X 内容' : '在应用内登录 X 以支持 NSFW 内容'}
          value={xCookiesConfigured ? '已配置' : '未配置'}
          onLongPress={() => onShowDetails({
            title: 'X 登录会话',
            description: '在应用内 WebView 登录 X，完成后会读取当前 WebView 会话并保存到应用私有目录。X 任务会通过 yt-dlp 的认证会话解析需要登录的内容。',
            value: xCookiesConfigured ? '已配置' : '未配置',
          })}
          trailing={(
            <View style={styles.settingActionGroup}>
              <Pressable
                onPress={onOpenXLogin}
                style={({ pressed }) => [styles.settingActionButton, pressed && styles.pressedState]}
                accessibilityRole="button"
                accessibilityLabel={xCookiesConfigured ? '重新登录 X' : '登录 X'}
              >
                <Text style={styles.settingActionText}>{xCookiesConfigured ? '重新登录' : '登录 X'}</Text>
              </Pressable>
              {xCookiesConfigured && (
                <Pressable
                  onPress={onClearXCookies}
                  style={({ pressed }) => [styles.settingActionButton, styles.settingActionButtonDanger, pressed && styles.pressedState]}
                  accessibilityRole="button"
                  accessibilityLabel="清除 X cookies"
                >
                  <Text style={styles.settingActionTextDanger}>清除</Text>
                </Pressable>
              )}
            </View>
          )}
        />
        {proxyEnabled && (
          <>
            <SettingDivider />
            <ProxyUrlField value={proxyUrl} onChange={(value) => onChangeSettings({ proxyUrl: value })} />
          </>
        )}
      </View>

      <Text style={styles.groupLabel}>运行状态</Text>
      <View style={styles.settingsCard}>
        <View style={styles.environmentRow}>
          <View style={[styles.environmentIcon, nativeReady ? styles.environmentIconOnline : styles.environmentIconOffline]}>
            <NativeIcon source={nativeReady ? ICONS.checkCircle : ICONS.error} tint={nativeReady ? theme.success : theme.warning} />
          </View>
          <View style={styles.settingCopy}>
            <Text style={styles.settingTitle}>{nativeReady ? '本地下载核心已连接' : '等待 Development Build'}</Text>
            <Text style={styles.settingDescription}>{nativeReady ? '可使用系统分享入口和本地下载队列' : 'Expo Go 只能预览界面，不能执行下载'}</Text>
          </View>
        </View>
      </View>

      <Text style={styles.groupLabel}>关于</Text>
      <View style={styles.aboutCard}>
        <View style={styles.aboutHeader}>
          <View style={styles.aboutIconContainer}>
            <NativeIcon source={ICONS.download} tint={theme.onPrimaryContainer} />
          </View>
          <View style={styles.aboutCopy}>
            <Text style={styles.aboutTitle}>MediaSaver</Text>
            <Text style={styles.aboutSubtitle}>Android 10+ · 本地解析 · 公开内容</Text>
          </View>
        </View>
        <Text style={styles.aboutText}>支持抖音、哔哩哔哩、X 和 YouTube 的公开视频与图片。</Text>
        <Text style={styles.aboutText}>分享文案中的文字、标签和链接混在一起也没关系，应用会自动提取支持的平台地址。</Text>
        <Text style={styles.aboutText}>首次原生下载会检查 Stable yt-dlp；离线时继续使用内置版本。文件保存在 Download/MediaSaver。</Text>
        <SecondaryButton label="查看使用帮助" icon={ICONS.info} onPress={onShowHelp} />
      </View>
    </ScrollView>
  );
}

function getSettingsSwitchColors(currentTheme: AppTheme) {
  return {
    checkedThumbColor: currentTheme.onPrimary,
    checkedTrackColor: currentTheme.primary,
    checkedBorderColor: currentTheme.primary,
    uncheckedThumbColor: currentTheme.outline,
    uncheckedTrackColor: currentTheme.surfaceContainerHighest,
    uncheckedBorderColor: currentTheme.outline,
  };
}

function ProxyUrlField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const nativeInputState = useNativeState(value);

  useEffect(() => {
    if (nativeInputState.value !== value) {
      nativeInputState.value = value;
    }
  }, [value, nativeInputState]);

  return (
    <View style={styles.proxyFieldSection}>
      <ComposeHost {...nativeHostProps} style={styles.proxyFieldHost}>
        <OutlinedTextField
          value={nativeInputState}
          onValueChange={onChange}
          singleLine
          maxLines={1}
          keyboardOptions={{
            capitalization: 'none',
            autoCorrectEnabled: false,
            keyboardType: 'uri',
            imeAction: 'done',
          }}
          textStyle={{ fontSize: 15, lineHeight: 20, color: theme.onSurface }}
          colors={{
            focusedTextColor: theme.onSurface,
            unfocusedTextColor: theme.onSurface,
            focusedContainerColor: theme.surfaceContainerLowest,
            unfocusedContainerColor: theme.surfaceContainerLowest,
            focusedIndicatorColor: theme.primary,
            unfocusedIndicatorColor: theme.outline,
            focusedLabelColor: theme.primary,
            unfocusedLabelColor: theme.onSurfaceVariant,
            focusedPlaceholderColor: theme.onSurfaceVariant,
            unfocusedPlaceholderColor: theme.onSurfaceVariant,
          }}
        >
          <OutlinedTextField.Label>
            <ComposeText color={theme.onSurfaceVariant} style={{ typography: 'bodySmall' }}>
              代理地址
            </ComposeText>
          </OutlinedTextField.Label>
          <OutlinedTextField.Placeholder>
            <ComposeText color={theme.onSurfaceVariant} style={{ typography: 'bodyLarge' }}>
              http://127.0.0.1:7890
            </ComposeText>
          </OutlinedTextField.Placeholder>
        </OutlinedTextField>
      </ComposeHost>
      <Text style={styles.proxyHelper}>
        支持 http://、socks5://，也可填写 user:password@host:port。保存后，新任务和解析请求会使用此代理。
      </Text>
      {!value.trim() && <Text style={styles.proxyValidation}>已开启代理，请填写代理地址</Text>}
    </View>
  );
}

function SettingRow({
  title,
  description,
  onLongPress,
  trailing,
}: {
  title: string;
  description: string;
  value?: string;
  onLongPress?: () => void;
  trailing: React.ReactNode;
}) {
  return (
    <Pressable
      onLongPress={onLongPress}
      delayLongPress={450}
      disabled={!onLongPress}
      style={({ pressed }) => [styles.settingRow, pressed && onLongPress && styles.pressedState]}
      accessibilityHint={onLongPress ? '长按查看详情' : undefined}
    >
      <View style={styles.settingCopy}>
        <Text style={styles.settingTitle} numberOfLines={1} ellipsizeMode="tail">{title}</Text>
        <Text style={styles.settingDescription} numberOfLines={1} ellipsizeMode="tail">{description}</Text>
      </View>
      {trailing}
    </Pressable>
  );
}

function SettingDivider() {
  return <View style={styles.settingDivider} />;
}

function EmptyTasks() {
  return (
    <View style={styles.emptyState}>
      <View style={styles.emptyIconContainer}>
        <NativeIcon source={ICONS.download} tint={theme.primary} />
      </View>
      <Text style={styles.emptyTitle}>还没有下载任务</Text>
      <Text style={styles.emptyText}>从其他 App 分享链接，或回到首页粘贴链接。</Text>
    </View>
  );
}

function AppNavigationBar({
  activeTab,
  activeTaskCount,
  onChangeTab,
  blurTarget,
}: {
  activeTab: Tab;
  activeTaskCount: number;
  onChangeTab: (tab: Tab) => void;
  blurTarget: RefObject<View | null>;
}) {
  const items: Array<{ tab: Tab; label: string; icon: number }> = [
    { tab: 'home', label: '下载', icon: ICONS.home },
    { tab: 'tasks', label: '任务', icon: ICONS.list },
    { tab: 'settings', label: '设置', icon: ICONS.settings },
  ];

  return (
    <View style={styles.navigationOverlay} pointerEvents="box-none">
      <View style={styles.floatingNavigationBar}>
        <BlurView
          blurTarget={blurTarget}
          blurMethod="dimezisBlurView"
          tint={theme.isDark ? 'dark' : 'light'}
          intensity={48}
          blurReductionFactor={2}
          style={StyleSheet.absoluteFill}
        />
        <View
          pointerEvents="none"
          style={[styles.floatingNavigationTint, { backgroundColor: withAlpha(theme.surfaceContainerHigh, 'A6') }]}
        />
        {items.map((item) => {
          const selected = activeTab === item.tab;
          const showBadge = item.tab === 'tasks' && activeTaskCount > 0;
          return (
            <Pressable
              key={item.tab}
              onPress={() => onChangeTab(item.tab)}
              style={({ pressed }) => [
                styles.floatingNavigationItem,
                selected && styles.floatingNavigationItemSelected,
                pressed && styles.pressedState,
              ]}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={item.label}
            >
              <NativeIcon source={item.icon} tint={selected ? theme.onPrimary : theme.onSurfaceVariant} />
              <Text style={[styles.floatingNavigationLabel, selected && styles.floatingNavigationLabelSelected]}>
                {item.label}
              </Text>
              {showBadge && (
                <View style={styles.floatingNavigationBadge} pointerEvents="none">
                  <Text style={styles.floatingNavigationBadgeText}>{activeTaskCount > 9 ? '9+' : activeTaskCount}</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function PrimaryButton({
  label,
  icon,
  onPress,
  disabled = false,
  compact = false,
  inline = false,
}: {
  label: string;
  icon: number;
  onPress: () => void;
  disabled?: boolean;
  compact?: boolean;
  inline?: boolean;
}) {
  return (
    <ComposeHost {...nativeHostProps} style={[styles.primaryButtonHost, compact && styles.compactButtonHost, inline && styles.inlineButtonHost]}>
      <ComposeButton
        onClick={onPress}
        enabled={!disabled}
        modifiers={[fillMaxWidth()]}
        colors={{
          containerColor: theme.primary,
          contentColor: theme.onPrimary,
          disabledContainerColor: theme.surfaceContainerHighest,
          disabledContentColor: theme.onSurfaceVariant,
        }}
      >
        <ComposeIcon source={icon} size={18} tint={disabled ? theme.onSurfaceVariant : theme.onPrimary} />
        <ComposeText color={disabled ? theme.onSurfaceVariant : theme.onPrimary} style={{ typography: 'labelLarge' }}>
          {label}
        </ComposeText>
      </ComposeButton>
    </ComposeHost>
  );
}

function SecondaryButton({ label, icon, onPress }: { label: string; icon: number; onPress: () => void }) {
  return (
    <ComposeHost {...nativeHostProps} style={styles.secondaryButtonHost}>
      <OutlinedButton
        onClick={onPress}
        modifiers={[fillMaxWidth()]}
        colors={{
          containerColor: theme.surface,
          contentColor: theme.primary,
        }}
      >
        <ComposeIcon source={icon} size={18} tint={theme.primary} />
        <ComposeText color={theme.primary} style={{ typography: 'labelLarge' }}>{label}</ComposeText>
      </OutlinedButton>
    </ComposeHost>
  );
}

function ClipboardButton({ onPress, fullWidth = false }: { onPress: () => void; fullWidth?: boolean }) {
  return (
    <ComposeHost {...nativeHostProps} style={[styles.clipboardButtonHost, fullWidth && styles.inlineClipboardButtonHost]}>
      <OutlinedButton
        onClick={onPress}
        colors={{
          containerColor: theme.surfaceContainerLowest,
          contentColor: theme.primary,
        }}
      >
        <ComposeIcon source={ICONS.link} size={16} tint={theme.primary} />
        <ComposeText color={theme.primary} style={{ typography: 'labelMedium' }}>读取剪贴板</ComposeText>
      </OutlinedButton>
    </ComposeHost>
  );
}

function XLoginDialog({
  visible,
  isSaving,
  onClose,
  onComplete,
}: {
  visible: boolean;
  isSaving: boolean;
  onClose: () => void;
  onComplete: () => void;
}) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.xLoginScreen}>
        <View style={styles.xLoginHeader}>
          <View style={styles.dialogHeadingCopy}>
            <Text style={styles.dialogTitle}>登录 X</Text>
            <Text style={styles.dialogSubtitle}>登录后可解析标记为 NSFW 的内容</Text>
          </View>
          <Pressable onPress={onClose} style={styles.dialogCloseButton} accessibilityRole="button" accessibilityLabel="关闭 X 登录">
            <Text style={styles.dialogCloseText}>×</Text>
          </Pressable>
        </View>

        <Text style={styles.xLoginNotice}>
          请在下方完成 X 登录。登录信息只用于当前设备的下载解析，会话保存在应用私有目录，不会显示或上传到其他服务。
        </Text>

        <View style={styles.xLoginWebViewContainer}>
          <WebView
            source={{ uri: 'https://x.com/i/flow/login' }}
            style={styles.xLoginWebView}
            javaScriptEnabled
            domStorageEnabled
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            setSupportMultipleWindows={false}
            startInLoadingState
          />
        </View>

        <View style={styles.xLoginActions}>
          <Pressable onPress={onClose} style={styles.dialogCancelButton} disabled={isSaving} accessibilityRole="button">
            <Text style={styles.dialogCancelText}>稍后登录</Text>
          </Pressable>
          <View style={styles.xLoginConfirmHost}>
            <PrimaryButton
              label={isSaving ? '正在保存…' : '完成登录'}
              icon={ICONS.checkCircle}
              onPress={onComplete}
              disabled={isSaving}
              compact
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

function HelpDialog({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="关闭帮助" />
        <View style={styles.dialogCard}>
          <View style={styles.dialogHeader}>
            <View style={styles.dialogHeadingCopy}>
              <Text style={styles.dialogTitle}>如何使用</Text>
              <Text style={styles.dialogSubtitle}>从分享文案快速保存公开内容</Text>
            </View>
            <Pressable onPress={onClose} style={styles.dialogCloseButton} accessibilityRole="button" accessibilityLabel="关闭">
              <Text style={styles.dialogCloseText}>×</Text>
            </Pressable>
          </View>

          <HelpStep number="1" title="复制内容" description="在抖音、哔哩哔哩、X 或 YouTube 中复制分享链接或完整分享文案。" />
          <HelpStep number="2" title="读取剪贴板" description="回到首页点击“读取剪贴板”，应用会自动提取支持平台的链接。" />
          <HelpStep number="3" title="开始下载" description="确认识别结果后点击“开始下载”，文件会保存到 Download/MediaSaver。" />

          <SecondaryButton label="知道了" icon={ICONS.checkCircle} onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

function HelpStep({ number, title, description }: { number: string; title: string; description: string }) {
  return (
    <View style={styles.helpStep}>
      <View style={styles.helpStepNumber}>
        <Text style={styles.helpStepNumberText}>{number}</Text>
      </View>
      <View style={styles.helpStepCopy}>
        <Text style={styles.helpStepTitle}>{title}</Text>
        <Text style={styles.helpStepDescription}>{description}</Text>
      </View>
    </View>
  );
}

function TaskActionSheet({
  task,
  onClose,
  onShowDetails,
  onOpenUrl,
  onCancel,
  onRetry,
  onDelete,
}: {
  task: DownloadTask | null;
  onClose: () => void;
  onShowDetails: (task: DownloadTask) => void;
  onOpenUrl: (url: string) => void;
  onCancel: (task: DownloadTask) => void;
  onRetry: (task: DownloadTask) => void;
  onDelete: (task: DownloadTask) => void;
}) {
  if (!task) return null;

  const isActive = ACTIVE_TASK_STATUSES.includes(task.status);
  const isFailed = task.status === 'failed';
  const run = (action: () => void) => {
    onClose();
    action();
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.taskMenuBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="关闭任务菜单" />
        <View style={styles.taskMenuSheet}>
          <View style={styles.taskMenuHandle} />
          <Text style={styles.taskMenuTitle} numberOfLines={1} ellipsizeMode="tail">
            {task.title ?? task.url}
          </Text>
          <Text style={styles.taskMenuSubtitle} numberOfLines={1} ellipsizeMode="tail">
            {getPlatformLabel(task.platform)} · {getTaskStatusText(task.status)}
          </Text>

          <View style={styles.taskMenuActions}>
            <TaskMenuAction
              icon={ICONS.info}
              label="查看任务详情"
              onPress={() => run(() => onShowDetails(task))}
            />
            <TaskMenuAction
              icon={ICONS.link}
              label="打开原始链接"
              onPress={() => run(() => void onOpenUrl(task.url))}
            />
            {isActive && (
              <TaskMenuAction
                icon={ICONS.error}
                label="取消下载"
                onPress={() => run(() => void onCancel(task))}
              />
            )}
            {isFailed && (
              <TaskMenuAction
                icon={ICONS.refresh}
                label="重试下载"
                onPress={() => run(() => void onRetry(task))}
              />
            )}
            <TaskMenuAction
              icon={ICONS.error}
              label={isActive ? '取消并删除当前任务' : '删除当前任务'}
              destructive
              onPress={() => onDelete(task)}
            />
          </View>

          <Pressable onPress={onClose} style={styles.taskMenuCancel} accessibilityRole="button">
            <Text style={styles.taskMenuCancelText}>取消</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function TaskMenuAction({
  icon,
  label,
  onPress,
  destructive = false,
}: {
  icon: number;
  label: string;
  onPress: () => void;
  destructive?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.taskMenuAction,
        destructive && styles.taskMenuActionDestructive,
        pressed && styles.pressedState,
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <NativeIcon source={icon} tint={destructive ? theme.onErrorContainer : theme.primary} />
      <Text style={[styles.taskMenuActionText, destructive && styles.taskMenuActionTextDestructive]}>{label}</Text>
    </Pressable>
  );
}

function DetailsDialog({
  request,
  onClose,
  onOpenUrl,
}: {
  request: DetailRequest | null;
  onClose: () => void;
  onOpenUrl: (url: string) => void;
}) {
  if (!request) return null;

  const isTask = request.kind === 'task';
  const task = isTask ? request.task : null;
  const setting = !isTask ? request.detail : null;
  const output = task?.outputUris?.length
    ? task.outputUris.join('\n')
    : task?.outputUri;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="关闭详情" />
        <View style={styles.dialogCard}>
          <View style={styles.dialogHeader}>
            <View style={styles.dialogHeadingCopy}>
              <Text style={styles.dialogTitle}>{isTask ? '任务详情' : setting?.title}</Text>
              <Text style={styles.dialogSubtitle}>{isTask ? '原始信息与下载状态' : '完整设置说明'}</Text>
            </View>
            <Pressable onPress={onClose} style={styles.dialogCloseButton} accessibilityRole="button" accessibilityLabel="关闭">
              <Text style={styles.dialogCloseText}>×</Text>
            </Pressable>
          </View>

          <ScrollView style={styles.detailsScroll} contentContainerStyle={styles.detailsScrollContent}>
            {task ? (
              <>
                <DetailRow label="平台" value={getPlatformLabel(task.platform)} />
                <DetailRow label="状态" value={getTaskStatusText(task.status)} />
                {task.title && <DetailRow label="标题" value={task.title} />}
                <DetailLinkRow label="原始链接" value={task.url} onPress={() => onOpenUrl(task.url)} />
                <DetailRow label="创建时间" value={formatTaskDate(task.createdAt)} />
                <DetailRow label="更新时间" value={formatTaskDate(task.updatedAt)} />
                {output && <DetailRow label="保存文件" value={output} />}
                {task.errorMessage && <DetailRow label="错误信息" value={task.errorMessage} valueStyle={styles.detailsErrorValue} />}
              </>
            ) : (
              <>
                <DetailRow label="当前值" value={setting?.value ?? '—'} />
                <DetailRow label="说明" value={setting?.description ?? ''} />
              </>
            )}
          </ScrollView>

          <SecondaryButton label="关闭" icon={ICONS.checkCircle} onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

function DetailRow({
  label,
  value,
  valueStyle,
}: {
  label: string;
  value: string;
  valueStyle?: object;
}) {
  return (
    <View style={styles.detailsRow}>
      <Text style={styles.detailsLabel}>{label}</Text>
      <Text selectable style={[styles.detailsValue, valueStyle]}>{value}</Text>
    </View>
  );
}

function DetailLinkRow({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  return (
    <View style={styles.detailsRow}>
      <Text style={styles.detailsLabel}>{label}</Text>
      <Pressable onPress={onPress} accessibilityRole="link" accessibilityLabel="打开原始链接">
        <Text selectable style={styles.detailsLink}>{value}</Text>
      </Pressable>
    </View>
  );
}

function formatTaskDate(value: number) {
  return new Date(value).toLocaleString();
}

function CleanupDialog({
  request,
  deleteFilesByDefault,
  deleteTasksByDefault,
  isCleaning,
  onClose,
  onConfirm,
}: {
  request: CleanupRequest | null;
  deleteFilesByDefault: boolean;
  deleteTasksByDefault: boolean;
  isCleaning: boolean;
  onClose: () => void;
  onConfirm: (deleteFiles: boolean, deleteRecords: boolean) => void;
}) {
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [deleteRecords, setDeleteRecords] = useState(false);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!request) return;
    setDeleteFiles(request.kind !== 'failed' && deleteFilesByDefault);
    setDeleteRecords(request.kind === 'failed' || deleteTasksByDefault);
    setValidationMessage(null);
  }, [deleteFilesByDefault, deleteTasksByDefault, request]);

  if (!request) return null;

  const isFailed = request.kind === 'failed';
  const isSingle = request.kind === 'single';
  const count = request.taskIds.length;
  const confirm = () => {
    if (!isFailed && !deleteFiles && !deleteRecords) {
      setValidationMessage('请至少选择删除文件或任务记录');
      return;
    }
    onConfirm(deleteFiles, deleteRecords);
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.modalBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="关闭清理对话框" />
        <View style={styles.dialogCard}>
          <View style={styles.dialogHeader}>
            <View style={styles.dialogHeadingCopy}>
              <Text style={styles.dialogTitle}>{isFailed ? '清理失败任务' : isSingle ? '删除当前任务' : '清理已下载任务'}</Text>
              <Text style={styles.dialogSubtitle}>{isSingle ? '选择是否同时删除本地文件' : `共 ${count} 个任务`}</Text>
            </View>
            <Pressable onPress={onClose} style={styles.dialogCloseButton} accessibilityRole="button" accessibilityLabel="关闭">
              <Text style={styles.dialogCloseText}>×</Text>
            </Pressable>
          </View>

          {isFailed ? (
            <View style={styles.dialogNotice}>
              <NativeIcon source={ICONS.error} tint={theme.error} />
              <Text style={styles.dialogNoticeText}>只删除失败任务记录，不会影响其他下载文件。</Text>
            </View>
          ) : (
            <>
              <Text style={styles.dialogBody}>
                {isSingle ? '请选择要删除的内容。默认选项可以在设置中修改。' : '请选择这次清理要处理的内容。默认选项可以在设置中修改。'}
              </Text>
              <DialogSwitchRow
                title="删除下载文件"
                description="同时删除 Download/MediaSaver 中的文件"
                value={deleteFiles}
                onChange={setDeleteFiles}
              />
              <DialogSwitchRow
                title="删除任务记录"
                description="从任务列表中移除这些记录"
                value={deleteRecords}
                onChange={setDeleteRecords}
              />
              {validationMessage && <Text style={styles.dialogValidationText}>{validationMessage}</Text>}
            </>
          )}

          <View style={styles.dialogActions}>
            <Pressable onPress={onClose} style={styles.dialogCancelButton} disabled={isCleaning} accessibilityRole="button">
              <Text style={styles.dialogCancelText}>取消</Text>
            </Pressable>
            <View style={styles.dialogConfirmHost}>
              <PrimaryButton
                label={isCleaning ? '正在处理…' : isSingle ? '确认删除' : '确认清理'}
                icon={ICONS.error}
                onPress={confirm}
                disabled={isCleaning}
                compact
              />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function DialogSwitchRow({
  title,
  description,
  value,
  onChange,
}: {
  title: string;
  description: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.dialogSwitchRow}>
      <View style={styles.settingCopy}>
        <Text style={styles.settingTitle}>{title}</Text>
        <Text style={styles.settingDescription}>{description}</Text>
      </View>
      <ComposeHost {...nativeHostProps} matchContents style={styles.switchHost}>
        <ComposeSwitch
          value={value}
          onCheckedChange={onChange}
          colors={{
            checkedThumbColor: theme.onPrimary,
            checkedTrackColor: theme.primary,
            checkedBorderColor: theme.primary,
            uncheckedThumbColor: theme.outline,
            uncheckedTrackColor: theme.surfaceContainerHighest,
            uncheckedBorderColor: theme.outline,
          }}
        />
      </ComposeHost>
    </View>
  );
}

function NativeIcon({ source, tint }: { source: number; tint: string }) {
  return (
    <ComposeHost {...nativeHostProps} matchContents style={styles.iconHost}>
      <ComposeIcon source={source} size={20} tint={tint} />
    </ComposeHost>
  );
}

function PlatformChip({ platform, compact = false }: { platform: SupportedPlatform; compact?: boolean }) {
  const color = getPlatformColor(platform);
  return (
    <View style={[styles.platformChip, compact && styles.platformChipCompact, { borderColor: withAlpha(color, '66') }]}>
      <View style={[styles.platformChipDot, { backgroundColor: color }]} />
      <Text style={styles.platformChipText}>{getPlatformLabel(platform)}</Text>
    </View>
  );
}

function InlineNotice({ message }: { message: string }) {
  return (
    <View style={styles.noticeCard}>
      <NativeIcon source={ICONS.info} tint={theme.warning} />
      <Text style={styles.noticeText}>{message}</Text>
    </View>
  );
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

function withAlpha(color: string, alpha: string) {
  return color.startsWith('#') && color.length >= 7 ? `${color.slice(0, 7)}${alpha}` : color;
}

function createStyles(currentTheme: AppTheme) {
  return StyleSheet.create({
  safeArea: {
    flex: 1,
    paddingTop: Platform.OS === 'android' ? RNStatusBar.currentHeight ?? 0 : 0,
    backgroundColor: currentTheme.background,
  },
  appShell: { flex: 1, backgroundColor: currentTheme.background },
  flex: { flex: 1 },
  content: { flex: 1 },
  topAppBar: {
    minHeight: 64,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.surface,
  },
  brandIconContainer: {
    width: 40,
    height: 40,
    borderRadius: shapes.medium,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.primaryContainer,
    marginRight: spacing.md,
  },
  brandIconHost: { width: 24, height: 24 },
  topAppBarCopy: { flex: 1 },
  topAppBarTitle: { color: theme.onSurface, fontSize: 20, lineHeight: 26, fontWeight: '600' },
  topAppBarSubtitle: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 16, marginTop: 1 },
  connectionPill: {
    minHeight: 32,
    paddingHorizontal: spacing.md,
    borderRadius: shapes.full,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.surfaceContainer,
  },
  connectionDot: { width: 8, height: 8, borderRadius: 4, marginRight: spacing.sm },
  connectionOnline: { backgroundColor: theme.success },
  connectionOffline: { backgroundColor: theme.warning },
  connectionText: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 16, fontWeight: '600' },
  centeredHomeContent: {
    flexGrow: 1,
    justifyContent: 'flex-start',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: 150,
    paddingBottom: spacing.xl,
  },
  centeredHomeColumn: { width: '100%', maxWidth: 520, alignItems: 'center' },
  homeWordmark: { width: '100%', maxWidth: 340, height: 170, marginBottom: spacing.xl },
  minimalInputBlock: { width: '100%' },
  filledTextFieldHost: { width: '100%', height: 56 },
  minimalActionsRow: { marginTop: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  homeContent: { padding: spacing.lg, paddingBottom: spacing.xxl },
  heroCard: {
    padding: spacing.xl,
    borderRadius: shapes.extraLarge,
    backgroundColor: theme.primaryContainer,
  },
  heroHeaderRow: { flexDirection: 'row', alignItems: 'center' },
  heroIconContainer: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.surfaceContainerLowest,
    marginRight: spacing.lg,
  },
  heroIconHost: { width: 30, height: 30 },
  heroHeadingCopy: { flex: 1 },
  heroEyebrow: { color: theme.onPrimaryContainer, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  heroTitle: { color: theme.onPrimaryContainer, fontSize: 28, lineHeight: 34, fontWeight: '700', marginTop: 2 },
  heroDescription: { color: theme.onPrimaryContainer, fontSize: 14, lineHeight: 20, marginTop: spacing.lg },
  platformChip: {
    minHeight: 32,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderRadius: shapes.full,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.surfaceContainerLowest,
  },
  platformChipCompact: { minHeight: 30, paddingHorizontal: 10 },
  platformChipDot: { width: 8, height: 8, borderRadius: 4, marginRight: spacing.sm },
  platformChipText: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 16, fontWeight: '600' },
  sectionHeading: {
    marginTop: spacing.xl,
    marginBottom: spacing.md,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  sectionTitle: { color: theme.onSurface, fontSize: 20, lineHeight: 26, fontWeight: '600' },
  sectionSubtitle: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 16, marginTop: 2 },
  sectionStep: { color: theme.primary, fontSize: 12, lineHeight: 16, fontWeight: '700' },
  inputCard: {
    padding: spacing.lg,
    borderRadius: shapes.extraLarge,
    backgroundColor: currentTheme.surfaceContainerLow,
  },
  inputCardHeader: { minHeight: 40, marginBottom: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  inputCardTitle: { color: theme.onSurface, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  nativeTextFieldHost: { width: '100%', height: 154 },
  inputMetaRow: { minHeight: 44, marginTop: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  detectedMeta: { flexDirection: 'row', alignItems: 'center' },
  detectedDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.outline, marginRight: spacing.sm },
  detectedDotActive: { backgroundColor: theme.success },
  detectedText: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 16 },
  inputHint: { color: theme.outline, fontSize: 12, lineHeight: 16 },
  primaryButtonHost: { width: '100%', height: 48, marginTop: spacing.sm },
  compactButtonHost: { height: 44, marginTop: 0 },
  inlineButtonHost: { flex: 1, width: 0 },
  secondaryButtonHost: { width: '100%', height: 48, marginTop: spacing.lg },
  clipboardButtonHost: { width: 128, height: 40 },
  inlineClipboardButtonHost: { flex: 1, width: 0, height: 44 },
  resultSection: { marginTop: spacing.xl },
  resultHeading: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md },
  resultCount: { minWidth: 24, height: 24, borderRadius: 12, marginLeft: spacing.sm, paddingHorizontal: 6, textAlign: 'center', textAlignVertical: 'center', color: theme.onPrimaryContainer, backgroundColor: theme.primaryContainer, fontSize: 12, fontWeight: '700' },
  linkCard: { borderRadius: shapes.extraLarge, backgroundColor: currentTheme.surfaceContainerLow, paddingHorizontal: spacing.lg },
  linkRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center' },
  dividedRow: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.outlineVariant },
  linkIconContainer: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginRight: spacing.md },
  iconHost: { width: 22, height: 22 },
  linkCopy: { flex: 1, minWidth: 0 },
  linkPlatform: { color: theme.onSurface, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  linkUrl: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 16, marginTop: 2 },
  noticeCard: { minHeight: 56, marginTop: spacing.md, padding: spacing.md, borderRadius: shapes.medium, flexDirection: 'row', alignItems: 'center', backgroundColor: theme.warningContainer },
  noticeText: { flex: 1, color: theme.onWarningContainer, fontSize: 13, lineHeight: 18, marginLeft: spacing.sm },
  navigationOverlay: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 88, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, alignItems: 'center', justifyContent: 'flex-end', zIndex: 10 },
  floatingNavigationBar: { alignSelf: 'center', maxWidth: '100%', marginHorizontal: spacing.sm, height: 60, padding: 4, borderRadius: 30, borderWidth: 0, overflow: 'hidden', flexDirection: 'row', alignItems: 'center' },
  floatingNavigationTint: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  floatingNavigationItem: { position: 'relative', flexGrow: 0, flexShrink: 0, minWidth: 92, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs },
  floatingNavigationItemSelected: { backgroundColor: withAlpha(currentTheme.primary, '80') },
  floatingNavigationLabel: { color: theme.onSurfaceVariant, fontSize: 11, lineHeight: 14, fontWeight: '700', marginTop: 1 },
  floatingNavigationLabelSelected: { color: currentTheme.onPrimary, fontWeight: '700' },
  floatingNavigationBadge: { position: 'absolute', top: 1, right: 8, minWidth: 17, height: 17, paddingHorizontal: 4, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.error },
  floatingNavigationBadgeText: { color: theme.onError, fontSize: 10, lineHeight: 13, fontWeight: '700' },
  taskList: { padding: spacing.lg, paddingBottom: 140, flexGrow: 1 },
  pageHeader: { marginBottom: spacing.lg, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  pageHeaderStandalone: { marginBottom: spacing.lg },
  pageHeaderCopy: { flex: 1, paddingRight: spacing.lg },
  pageTitle: { color: theme.onSurface, fontSize: 28, lineHeight: 36, fontWeight: '600' },
  pageSubtitle: { color: theme.onSurfaceVariant, fontSize: 13, lineHeight: 18, marginTop: spacing.sm },
  taskCountContainer: { minWidth: 58, minHeight: 58, padding: spacing.sm, borderRadius: shapes.large, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.primaryContainer },
  taskCount: { color: theme.onPrimaryContainer, fontSize: 22, lineHeight: 26, fontWeight: '700' },
  taskCountLabel: { color: theme.onPrimaryContainer, fontSize: 10, lineHeight: 14, marginTop: 1 },
  taskActionsRow: { marginBottom: spacing.lg, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  taskBulkAction: { minHeight: 40, paddingHorizontal: spacing.md, borderRadius: shapes.full, flexDirection: 'row', alignItems: 'center', backgroundColor: currentTheme.surfaceContainer },
  taskBulkActionText: { color: theme.primary, fontSize: 12, lineHeight: 16, fontWeight: '700', marginLeft: spacing.xs },
  pressedState: { opacity: 0.72 },
  taskCard: { padding: spacing.lg, borderRadius: shapes.extraLarge, backgroundColor: currentTheme.surfaceContainerLow, overflow: 'hidden' },
  taskCardFailed: { backgroundColor: withAlpha(currentTheme.errorContainer, '66') },
  taskCardCompleted: { backgroundColor: withAlpha(currentTheme.successContainer, '66') },
  taskTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  taskStatusContainer: { flexDirection: 'row', alignItems: 'center' },
  taskStatus: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 16, fontWeight: '600', marginLeft: spacing.sm },
  errorText: { color: theme.error },
  successText: { color: theme.success },
  taskTitle: { color: theme.onSurface, fontSize: 15, lineHeight: 21, fontWeight: '600', marginTop: spacing.md },
  taskUrlButton: { minWidth: 0, alignSelf: 'stretch' },
  taskUrl: { color: theme.onSurfaceVariant, fontSize: 11, lineHeight: 16, marginTop: 3 },
  progressHost: { height: 8, marginTop: spacing.lg },
  progressComposeHost: { flex: 1, width: '100%' },
  taskBottomRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center' },
  progressText: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 16, flex: 1 },
  taskActionButton: { minHeight: 48, minWidth: 48, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  taskAction: { color: theme.primary, fontSize: 13, lineHeight: 18, fontWeight: '700', marginLeft: spacing.xs },
  taskErrorContainer: { marginTop: spacing.sm, padding: spacing.md, borderRadius: shapes.medium, flexDirection: 'row', alignItems: 'flex-start', backgroundColor: theme.errorContainer },
  taskError: { flex: 1, color: theme.onErrorContainer, fontSize: 12, lineHeight: 18, marginLeft: spacing.sm },
  taskSeparator: { height: spacing.md },
  emptyState: { alignItems: 'center', justifyContent: 'center', paddingTop: 72, paddingHorizontal: spacing.xl },
  emptyIconContainer: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.primaryContainer },
  emptyTitle: { color: theme.onSurface, fontSize: 18, lineHeight: 24, fontWeight: '600', marginTop: spacing.lg },
  emptyText: { color: theme.onSurfaceVariant, fontSize: 13, lineHeight: 18, textAlign: 'center', marginTop: spacing.sm },
  settingsContent: { padding: spacing.lg, paddingBottom: 140 },
  groupLabel: { color: theme.primary, fontSize: 14, lineHeight: 20, fontWeight: '700', marginBottom: spacing.sm, marginTop: spacing.md },
  settingsCard: { borderRadius: shapes.extraLarge, backgroundColor: currentTheme.surfaceContainerLow, paddingHorizontal: spacing.lg, overflow: 'hidden' },
  settingRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center' },
  settingCopy: { flex: 1, paddingRight: spacing.md },
  settingTitle: { color: theme.onSurface, fontSize: 15, lineHeight: 20, fontWeight: '600' },
  settingDescription: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 16, marginTop: 3 },
  settingValue: { color: theme.primary, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  settingValueSmall: { maxWidth: 128, color: theme.onSurfaceVariant, fontSize: 11, lineHeight: 16, fontWeight: '600', textAlign: 'right' },
  settingActionGroup: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  settingActionButton: { minHeight: 36, paddingHorizontal: spacing.sm, borderRadius: shapes.full, alignItems: 'center', justifyContent: 'center', backgroundColor: currentTheme.primaryContainer },
  settingActionButtonDanger: { backgroundColor: currentTheme.errorContainer },
  settingActionText: { color: currentTheme.onPrimaryContainer, fontSize: 11, lineHeight: 16, fontWeight: '700' },
  settingActionTextDanger: { color: currentTheme.onErrorContainer, fontSize: 11, lineHeight: 16, fontWeight: '700' },
  settingDivider: { height: StyleSheet.hairlineWidth, backgroundColor: currentTheme.surfaceContainerHigh },
  switchHost: { width: 52, height: 32 },
  proxyFieldSection: { paddingVertical: spacing.lg },
  proxyFieldHost: { width: '100%', height: 64 },
  proxyHelper: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 17, marginTop: spacing.sm },
  proxyValidation: { color: theme.error, fontSize: 12, lineHeight: 17, marginTop: spacing.xs },
  environmentRow: { minHeight: 88, flexDirection: 'row', alignItems: 'center' },
  environmentIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginRight: spacing.md },
  environmentIconOnline: { backgroundColor: theme.successContainer },
  environmentIconOffline: { backgroundColor: theme.warningContainer },
  aboutCard: { marginTop: spacing.xl, padding: spacing.lg, borderRadius: shapes.large, backgroundColor: theme.primaryContainer },
  aboutHeader: { flexDirection: 'row', alignItems: 'center' },
  aboutIconContainer: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceContainerLowest, marginRight: spacing.md },
  aboutCopy: { flex: 1 },
  aboutTitle: { color: theme.onPrimaryContainer, fontSize: 17, lineHeight: 23, fontWeight: '700' },
  aboutSubtitle: { color: theme.onPrimaryContainer, fontSize: 12, lineHeight: 17, marginTop: 1 },
  aboutText: { color: theme.onPrimaryContainer, fontSize: 12, lineHeight: 18, marginTop: spacing.lg },
  modalBackdrop: { flex: 1, padding: spacing.lg, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(25, 28, 32, 0.48)' },
  dialogCard: { width: '100%', maxWidth: 440, padding: spacing.xl, borderRadius: shapes.extraLarge, backgroundColor: theme.surfaceContainerLowest },
  xLoginScreen: { flex: 1, paddingTop: Platform.OS === 'android' ? RNStatusBar.currentHeight ?? 0 : 0, backgroundColor: currentTheme.surface },
  xLoginHeader: { minHeight: 72, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center', backgroundColor: currentTheme.surfaceContainerLowest },
  xLoginNotice: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, color: currentTheme.onSurfaceVariant, fontSize: 12, lineHeight: 18, backgroundColor: currentTheme.surfaceContainer },
  xLoginWebViewContainer: { flex: 1, margin: spacing.md, overflow: 'hidden', borderRadius: shapes.large, backgroundColor: currentTheme.surfaceContainerLowest },
  xLoginWebView: { flex: 1, backgroundColor: currentTheme.surfaceContainerLowest },
  xLoginActions: { minHeight: 68, paddingHorizontal: spacing.lg, paddingBottom: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', backgroundColor: currentTheme.surfaceContainerLowest },
  xLoginConfirmHost: { width: 132, height: 44, marginLeft: spacing.sm },
  taskMenuBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(25, 28, 32, 0.48)' },
  taskMenuSheet: { width: '100%', maxWidth: 560, alignSelf: 'center', padding: spacing.lg, paddingBottom: spacing.xl, borderTopLeftRadius: shapes.extraLarge, borderTopRightRadius: shapes.extraLarge, backgroundColor: currentTheme.surfaceContainerLowest },
  taskMenuHandle: { alignSelf: 'center', width: 36, height: 4, marginBottom: spacing.lg, borderRadius: 2, backgroundColor: currentTheme.outlineVariant },
  taskMenuTitle: { color: currentTheme.onSurface, fontSize: 17, lineHeight: 23, fontWeight: '700' },
  taskMenuSubtitle: { color: currentTheme.onSurfaceVariant, fontSize: 12, lineHeight: 16, marginTop: spacing.xs },
  taskMenuActions: { marginTop: spacing.lg, gap: spacing.sm },
  taskMenuAction: { minHeight: 52, paddingHorizontal: spacing.md, borderRadius: shapes.large, flexDirection: 'row', alignItems: 'center', backgroundColor: currentTheme.surfaceContainer },
  taskMenuActionDestructive: { backgroundColor: currentTheme.errorContainer },
  taskMenuActionText: { color: currentTheme.onSurface, fontSize: 14, lineHeight: 20, fontWeight: '600', marginLeft: spacing.md },
  taskMenuActionTextDestructive: { color: currentTheme.onErrorContainer },
  taskMenuCancel: { minHeight: 48, marginTop: spacing.md, borderRadius: shapes.large, alignItems: 'center', justifyContent: 'center', backgroundColor: currentTheme.surfaceContainerHigh },
  taskMenuCancelText: { color: currentTheme.primary, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  detailsScroll: { maxHeight: 360, marginTop: spacing.lg },
  detailsScrollContent: { paddingBottom: spacing.sm },
  detailsRow: { marginBottom: spacing.lg },
  detailsLabel: { color: theme.primary, fontSize: 12, lineHeight: 16, fontWeight: '700' },
  detailsValue: { color: theme.onSurface, fontSize: 14, lineHeight: 20, marginTop: spacing.xs },
  detailsLink: { color: theme.primary, fontSize: 14, lineHeight: 20, marginTop: spacing.xs, textDecorationLine: 'underline' },
  detailsErrorValue: { color: theme.error },
  dialogHeader: { flexDirection: 'row', alignItems: 'flex-start' },
  dialogHeadingCopy: { flex: 1, paddingRight: spacing.md },
  dialogTitle: { color: theme.onSurface, fontSize: 22, lineHeight: 28, fontWeight: '700' },
  dialogSubtitle: { color: theme.onSurfaceVariant, fontSize: 13, lineHeight: 18, marginTop: spacing.xs },
  dialogCloseButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceContainer },
  dialogCloseText: { color: theme.onSurfaceVariant, fontSize: 28, lineHeight: 30, fontWeight: '300' },
  helpStep: { marginTop: spacing.lg, flexDirection: 'row', alignItems: 'flex-start' },
  helpStepNumber: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.primaryContainer },
  helpStepNumberText: { color: theme.onPrimaryContainer, fontSize: 13, lineHeight: 18, fontWeight: '700' },
  helpStepCopy: { flex: 1, paddingLeft: spacing.md },
  helpStepTitle: { color: theme.onSurface, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  helpStepDescription: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 18, marginTop: 2 },
  dialogBody: { color: theme.onSurfaceVariant, fontSize: 13, lineHeight: 19, marginTop: spacing.xl },
  dialogNotice: { marginTop: spacing.xl, padding: spacing.md, borderRadius: shapes.medium, flexDirection: 'row', alignItems: 'center', backgroundColor: theme.errorContainer },
  dialogNoticeText: { flex: 1, color: theme.onErrorContainer, fontSize: 13, lineHeight: 18, marginLeft: spacing.sm },
  dialogSwitchRow: { minHeight: 72, marginTop: spacing.md, paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.outlineVariant },
  dialogValidationText: { color: theme.error, fontSize: 12, lineHeight: 18, marginTop: spacing.sm },
  dialogActions: { marginTop: spacing.xl, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' },
  dialogCancelButton: { minHeight: 44, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center' },
  dialogCancelText: { color: theme.primary, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  dialogConfirmHost: { width: 132, height: 44, marginLeft: spacing.sm },
  });
}
