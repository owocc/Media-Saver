import { StatusBar } from 'expo-status-bar';
import * as Clipboard from 'expo-clipboard';
import { useShareIntent } from 'expo-share-intent';
import {
  Host as ComposeHost,
  Icon as ComposeIcon,
  LinearProgressIndicator,
  NavigationBar,
  NavigationBarItem,
  OutlinedButton,
  OutlinedTextField,
  Switch as ComposeSwitch,
  Text as ComposeText,
  useNativeState,
  Button as ComposeButton,
} from '@expo/ui/jetpack-compose';
import { fillMaxWidth } from '@expo/ui/jetpack-compose/modifiers';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  StatusBar as RNStatusBar,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  cancelDownload,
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
import { materialTheme as theme, nativeHostProps, shapes, spacing } from './src/material-theme';
import type { DownloadTask, ExtractedLink, MediaSaverSettings, SupportedPlatform } from './src/types';

type Tab = 'home' | 'tasks' | 'settings';

const EMPTY_TEXT = '粘贴抖音、B站、X 或 YouTube 的分享文案';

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

type CleanupRequest = {
  kind: 'failed' | 'downloaded';
  taskIds: string[];
};

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('home');
  const [input, setInput] = useState('');
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [includeThumbnail, setIncludeThumbnail] = useState(false);
  const [deleteFilesByDefault, setDeleteFilesByDefault] = useState(false);
  const [deleteTasksByDefault, setDeleteTasksByDefault] = useState(false);
  const [useSystemVpn, setUseSystemVpn] = useState(true);
  const [proxyEnabled, setProxyEnabled] = useState(false);
  const [proxyUrl, setProxyUrl] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [helpVisible, setHelpVisible] = useState(false);
  const [cleanupRequest, setCleanupRequest] = useState<CleanupRequest | null>(null);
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

  const pageTitle = activeTab === 'home' ? 'MediaSaver' : activeTab === 'tasks' ? '下载任务' : '设置';
  const pageSubtitle = activeTab === 'home'
    ? '公开内容 · 本地下载队列'
    : nativeReady
      ? '本地下载核心已连接'
      : '需要安装 Development Build';

  return (
    <View style={styles.safeArea}>
      <StatusBar style="dark" />
      <View style={styles.appShell}>
        <View style={styles.topAppBar}>
          <View style={styles.brandIconContainer}>
            <ComposeHost {...nativeHostProps} matchContents style={styles.brandIconHost}>
              <ComposeIcon source={ICONS.download} size={22} tint={theme.primary} contentDescription="MediaSaver" />
            </ComposeHost>
          </View>
          <View style={styles.topAppBarCopy}>
            <Text style={styles.topAppBarTitle}>{pageTitle}</Text>
            <Text style={styles.topAppBarSubtitle}>{pageSubtitle}</Text>
          </View>
          <View style={styles.connectionPill} accessibilityLabel={nativeReady ? '下载核心已连接' : '下载核心未连接'}>
            <View style={[styles.connectionDot, nativeReady ? styles.connectionOnline : styles.connectionOffline]} />
            <Text style={styles.connectionText}>{nativeReady ? '就绪' : '离线'}</Text>
          </View>
        </View>

        <View style={styles.content}>
          {activeTab === 'home' && (
            <HomeScreen
              input={input}
              isSubmitting={isSubmitting}
              notice={notice}
              onChangeInput={setInput}
              onSubmit={handlePaste}
              onReadClipboard={handleReadClipboard}
              onShowHelp={() => setHelpVisible(true)}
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
              nativeReady={nativeReady}
              onChangeSettings={handleSettingsChange}
              onShowHelp={() => setHelpVisible(true)}
            />
          )}
        </View>

        <AppNavigationBar activeTab={activeTab} activeTaskCount={activeTasks.length + failedTasks.length} onChangeTab={setActiveTab} />
      </View>

      <HelpDialog visible={helpVisible} onClose={() => setHelpVisible(false)} />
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
  onShowHelp,
}: {
  input: string;
  isSubmitting: boolean;
  notice: string | null;
  onChangeInput: (value: string) => void;
  onSubmit: () => void;
  onReadClipboard: () => void;
  onShowHelp: () => void;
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
          <View style={styles.heroHeaderRow}>
            <View style={styles.heroIconContainer}>
              <ComposeHost {...nativeHostProps} matchContents style={styles.heroIconHost}>
                <ComposeIcon source={ICONS.download} size={28} tint={theme.primary} contentDescription="下载" />
              </ComposeHost>
            </View>
            <View style={styles.heroHeadingCopy}>
              <Text style={styles.heroEyebrow}>快速保存</Text>
              <Text style={styles.heroTitle}>把链接交给我</Text>
            </View>
          </View>
          <Text style={styles.heroDescription}>
            分享链接或粘贴完整文案，MediaSaver 会自动识别并加入本地下载队列。
          </Text>
        </View>

        <View style={styles.sectionHeading}>
          <View>
            <Text style={styles.sectionTitle}>新建下载</Text>
            <Text style={styles.sectionSubtitle}>支持分享文案中的多个链接</Text>
          </View>
          <Text style={styles.sectionStep}>01</Text>
        </View>

        <View style={styles.inputCard}>
          <View style={styles.inputCardHeader}>
            <Text style={styles.inputCardTitle}>分享文案或链接</Text>
            <ClipboardButton onPress={onReadClipboard} />
          </View>
          <ComposeHost
            {...nativeHostProps}
            style={styles.nativeTextFieldHost}
          >
            <OutlinedTextField
              value={nativeInputState}
              onValueChange={onChangeInput}
              minLines={5}
              maxLines={5}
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
                  分享文案或链接
                </ComposeText>
              </OutlinedTextField.Label>
              <OutlinedTextField.Placeholder>
                <ComposeText color={theme.onSurfaceVariant} style={{ typography: 'bodyLarge' }}>
                  {EMPTY_TEXT}
                </ComposeText>
              </OutlinedTextField.Placeholder>
            </OutlinedTextField>
          </ComposeHost>

          <View style={styles.inputMetaRow}>
            <View style={styles.detectedMeta}>
              <View style={[styles.detectedDot, links.length > 0 && styles.detectedDotActive]} />
              <Text style={styles.detectedText}>
                {links.length > 0 ? `已识别 ${links.length} 个链接` : '等待识别链接'}
              </Text>
            </View>
            <Text style={styles.inputHint}>自动匹配平台</Text>
          </View>

          <PrimaryButton label={isSubmitting ? '正在加入…' : '开始下载'} icon={ICONS.download} onPress={onSubmit} disabled={isSubmitting} />
        </View>

        {links.length > 0 && (
          <View style={styles.resultSection}>
            <View style={styles.resultHeading}>
              <Text style={styles.sectionTitle}>识别结果</Text>
              <Text style={styles.resultCount}>{links.length}</Text>
            </View>
            <View style={styles.linkCard}>
              {links.map((link, index) => (
                <View key={link.url} style={[styles.linkRow, index < links.length - 1 && styles.dividedRow]}>
                  <View style={[styles.linkIconContainer, { backgroundColor: withAlpha(getPlatformColor(link.platform), '20') }]}>
                    <NativeIcon source={ICONS.link} tint={getPlatformColor(link.platform)} />
                  </View>
                  <View style={styles.linkCopy}>
                    <Text style={styles.linkPlatform}>{getPlatformLabel(link.platform)}</Text>
                    <Text style={styles.linkUrl} numberOfLines={1}>{link.url}</Text>
                  </View>
                  <NativeIcon source={ICONS.checkCircle} tint={theme.success} />
                </View>
              ))}
            </View>
          </View>
        )}

        {notice && <InlineNotice message={notice} />}

        <SecondaryButton label="使用帮助" icon={ICONS.info} onPress={onShowHelp} />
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
      renderItem={({ item }) => <TaskCard task={item} onCancel={onCancel} onRetry={onRetry} />}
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
}: {
  task: DownloadTask;
  onCancel: (task: DownloadTask) => void;
  onRetry: (task: DownloadTask) => void;
}) {
  const isActive = ['queued', 'resolving', 'downloading', 'merging', 'publishing'].includes(task.status);
  const isFailed = task.status === 'failed';
  const isCompleted = ['completed', 'partial'].includes(task.status);
  const statusText = getTaskStatusText(task.status);

  return (
    <View style={[styles.taskCard, isFailed && styles.taskCardFailed, isCompleted && styles.taskCardCompleted]}>
      <View style={styles.taskTopRow}>
        <PlatformChip platform={task.platform} />
        <View style={styles.taskStatusContainer}>
          {isCompleted && <NativeIcon source={ICONS.checkCircle} tint={theme.success} />}
          <Text style={[styles.taskStatus, isFailed && styles.errorText, isCompleted && styles.successText]}>{statusText}</Text>
        </View>
      </View>

      <Text style={styles.taskTitle} numberOfLines={2}>{task.title ?? task.url}</Text>
      {task.title && <Text style={styles.taskUrl} numberOfLines={1}>{task.url}</Text>}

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
    </View>
  );
}

function SettingsScreen({
  includeThumbnail,
  deleteFilesByDefault,
  deleteTasksByDefault,
  useSystemVpn,
  proxyEnabled,
  proxyUrl,
  nativeReady,
  onChangeSettings,
  onShowHelp,
}: {
  includeThumbnail: boolean;
  deleteFilesByDefault: boolean;
  deleteTasksByDefault: boolean;
  useSystemVpn: boolean;
  proxyEnabled: boolean;
  proxyUrl: string;
  nativeReady: boolean;
  onChangeSettings: (patch: Partial<MediaSaverSettings>) => void;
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
        <SettingRow title="默认画质" description="最高 1080p，优先兼容 MP4" trailing={<Text style={styles.settingValue}>1080p</Text>} />
        <SettingDivider />
        <SettingRow
          title="同时保存视频封面"
          description="图片帖按公开页面可见图片保存"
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
        <SettingRow title="保存位置" description="Android 公共下载目录" trailing={<Text style={styles.settingValueSmall}>Download/MediaSaver</Text>} />
      </View>

      <Text style={styles.groupLabel}>任务清理</Text>
      <View style={styles.settingsCard}>
        <SettingRow
          title="清理时默认删除文件"
          description="确认清理已下载任务时，默认勾选公共下载文件"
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

const settingsSwitchColors = {
  checkedThumbColor: theme.onPrimary,
  checkedTrackColor: theme.primary,
  checkedBorderColor: theme.primary,
  uncheckedThumbColor: theme.outline,
  uncheckedTrackColor: theme.surfaceContainerHighest,
  uncheckedBorderColor: theme.outline,
};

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
  trailing,
}: {
  title: string;
  description: string;
  trailing: React.ReactNode;
}) {
  return (
    <View style={styles.settingRow}>
      <View style={styles.settingCopy}>
        <Text style={styles.settingTitle}>{title}</Text>
        <Text style={styles.settingDescription}>{description}</Text>
      </View>
      {trailing}
    </View>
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
}: {
  activeTab: Tab;
  activeTaskCount: number;
  onChangeTab: (tab: Tab) => void;
}) {
  const items: Array<{ tab: Tab; label: string; icon: number }> = [
    { tab: 'home', label: '下载', icon: ICONS.home },
    { tab: 'tasks', label: '任务', icon: ICONS.list },
    { tab: 'settings', label: '设置', icon: ICONS.settings },
  ];

  return (
    <View style={styles.navigationWrapper}>
      <ComposeHost {...nativeHostProps} style={styles.navigationHost}>
        <NavigationBar containerColor={theme.surfaceContainer} contentColor={theme.onSurfaceVariant}>
          {items.map((item) => (
            <NavigationBarItem
              key={item.tab}
              selected={activeTab === item.tab}
              onClick={() => onChangeTab(item.tab)}
              alwaysShowLabel
              colors={{
                selectedIconColor: theme.onPrimaryContainer,
                selectedTextColor: theme.onSurface,
                selectedIndicatorColor: theme.primaryContainer,
                unselectedIconColor: theme.onSurfaceVariant,
                unselectedTextColor: theme.onSurfaceVariant,
              }}
            >
              <NavigationBarItem.Icon>
                <ComposeIcon source={item.icon} size={24} />
              </NavigationBarItem.Icon>
              <NavigationBarItem.SelectedIcon>
                <ComposeIcon source={item.icon} size={24} />
              </NavigationBarItem.SelectedIcon>
              <NavigationBarItem.Label>
                <ComposeText style={{ typography: 'labelMedium' }}>{item.label}</ComposeText>
              </NavigationBarItem.Label>
            </NavigationBarItem>
          ))}
        </NavigationBar>
      </ComposeHost>
      {activeTaskCount > 0 && (
        <View style={styles.navigationBadge} pointerEvents="none">
          <Text style={styles.navigationBadgeText}>{activeTaskCount > 9 ? '9+' : activeTaskCount}</Text>
        </View>
      )}
    </View>
  );
}

function PrimaryButton({
  label,
  icon,
  onPress,
  disabled = false,
  compact = false,
}: {
  label: string;
  icon: number;
  onPress: () => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <ComposeHost {...nativeHostProps} style={[styles.primaryButtonHost, compact && styles.compactButtonHost]}>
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

function ClipboardButton({ onPress }: { onPress: () => void }) {
  return (
    <ComposeHost {...nativeHostProps} style={styles.clipboardButtonHost}>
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
    setDeleteFiles(request.kind === 'downloaded' && deleteFilesByDefault);
    setDeleteRecords(request.kind === 'failed' || deleteTasksByDefault);
    setValidationMessage(null);
  }, [deleteFilesByDefault, deleteTasksByDefault, request]);

  if (!request) return null;

  const isFailed = request.kind === 'failed';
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
              <Text style={styles.dialogTitle}>{isFailed ? '清理失败任务' : '清理已下载任务'}</Text>
              <Text style={styles.dialogSubtitle}>共 {count} 个任务</Text>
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
              <Text style={styles.dialogBody}>请选择这次清理要处理的内容。默认选项可以在设置中修改。</Text>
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
                label={isCleaning ? '正在清理…' : '确认清理'}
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
  return color.length === 7 ? `${color}${alpha}` : color;
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    paddingTop: Platform.OS === 'android' ? RNStatusBar.currentHeight ?? 0 : 0,
    backgroundColor: theme.background,
  },
  appShell: { flex: 1, backgroundColor: theme.background },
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
    borderRadius: shapes.large,
    borderWidth: 1,
    borderColor: theme.outlineVariant,
    backgroundColor: theme.surfaceContainerLowest,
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
  secondaryButtonHost: { width: '100%', height: 48, marginTop: spacing.lg },
  clipboardButtonHost: { width: 128, height: 40 },
  resultSection: { marginTop: spacing.xl },
  resultHeading: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md },
  resultCount: { minWidth: 24, height: 24, borderRadius: 12, marginLeft: spacing.sm, paddingHorizontal: 6, textAlign: 'center', textAlignVertical: 'center', color: theme.onPrimaryContainer, backgroundColor: theme.primaryContainer, fontSize: 12, fontWeight: '700' },
  linkCard: { borderRadius: shapes.large, borderWidth: 1, borderColor: theme.outlineVariant, backgroundColor: theme.surfaceContainerLowest, paddingHorizontal: spacing.lg },
  linkRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center' },
  dividedRow: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.outlineVariant },
  linkIconContainer: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginRight: spacing.md },
  iconHost: { width: 22, height: 22 },
  linkCopy: { flex: 1, minWidth: 0 },
  linkPlatform: { color: theme.onSurface, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  linkUrl: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 16, marginTop: 2 },
  noticeCard: { minHeight: 56, marginTop: spacing.md, padding: spacing.md, borderRadius: shapes.medium, flexDirection: 'row', alignItems: 'center', backgroundColor: theme.warningContainer },
  noticeText: { flex: 1, color: theme.onWarningContainer, fontSize: 13, lineHeight: 18, marginLeft: spacing.sm },
  navigationWrapper: { height: 80, position: 'relative', backgroundColor: theme.surfaceContainer },
  navigationHost: { flex: 1, width: '100%' },
  navigationBadge: { position: 'absolute', top: 8, left: '50%', marginLeft: 18, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.error },
  navigationBadgeText: { color: theme.onError, fontSize: 10, lineHeight: 13, fontWeight: '700' },
  taskList: { padding: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 },
  pageHeader: { marginBottom: spacing.lg, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  pageHeaderStandalone: { marginBottom: spacing.lg },
  pageHeaderCopy: { flex: 1, paddingRight: spacing.lg },
  pageTitle: { color: theme.onSurface, fontSize: 28, lineHeight: 36, fontWeight: '600' },
  pageSubtitle: { color: theme.onSurfaceVariant, fontSize: 13, lineHeight: 18, marginTop: spacing.sm },
  taskCountContainer: { minWidth: 58, minHeight: 58, padding: spacing.sm, borderRadius: shapes.large, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.primaryContainer },
  taskCount: { color: theme.onPrimaryContainer, fontSize: 22, lineHeight: 26, fontWeight: '700' },
  taskCountLabel: { color: theme.onPrimaryContainer, fontSize: 10, lineHeight: 14, marginTop: 1 },
  taskActionsRow: { marginBottom: spacing.lg, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  taskBulkAction: { minHeight: 40, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: theme.outlineVariant, borderRadius: shapes.full, flexDirection: 'row', alignItems: 'center', backgroundColor: theme.surfaceContainerLowest },
  taskBulkActionText: { color: theme.primary, fontSize: 12, lineHeight: 16, fontWeight: '700', marginLeft: spacing.xs },
  pressedState: { opacity: 0.72 },
  taskCard: { padding: spacing.lg, borderRadius: shapes.large, borderWidth: 1, borderColor: theme.outlineVariant, backgroundColor: theme.surfaceContainerLowest },
  taskCardFailed: { borderColor: theme.errorContainer },
  taskCardCompleted: { borderColor: theme.successContainer },
  taskTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  taskStatusContainer: { flexDirection: 'row', alignItems: 'center' },
  taskStatus: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 16, fontWeight: '600', marginLeft: spacing.sm },
  errorText: { color: theme.error },
  successText: { color: theme.success },
  taskTitle: { color: theme.onSurface, fontSize: 15, lineHeight: 21, fontWeight: '600', marginTop: spacing.lg },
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
  settingsContent: { padding: spacing.lg, paddingBottom: spacing.xxl },
  groupLabel: { color: theme.primary, fontSize: 14, lineHeight: 20, fontWeight: '700', marginBottom: spacing.sm, marginTop: spacing.md },
  settingsCard: { borderRadius: shapes.large, borderWidth: 1, borderColor: theme.outlineVariant, backgroundColor: theme.surfaceContainerLowest, paddingHorizontal: spacing.lg },
  settingRow: { minHeight: 76, flexDirection: 'row', alignItems: 'center' },
  settingCopy: { flex: 1, paddingRight: spacing.md },
  settingTitle: { color: theme.onSurface, fontSize: 15, lineHeight: 20, fontWeight: '600' },
  settingDescription: { color: theme.onSurfaceVariant, fontSize: 12, lineHeight: 17, marginTop: 3 },
  settingValue: { color: theme.primary, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  settingValueSmall: { maxWidth: 128, color: theme.onSurfaceVariant, fontSize: 11, lineHeight: 16, fontWeight: '600', textAlign: 'right' },
  settingDivider: { height: StyleSheet.hairlineWidth, backgroundColor: theme.outlineVariant },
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
