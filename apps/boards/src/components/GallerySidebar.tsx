import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { BOARD_TEMPLATES, type BoardMeta } from '../storage';
import { AnimatedPillButton } from './ui/MotionPrimitives';
import { MoreDotsIcon, PlusIcon } from './ui/icons';
import type { BoardsTheme } from './ui/theme';

export type GallerySection = 'all' | 'recent' | 'starred' | 'templates' | 'trash' | `folder:${string}`;

export interface GalleryFolderLike {
  readonly id: string;
  readonly name: string;
}

export const GALLERY_PRIMARY_SECTIONS: readonly {
  readonly id: 'all' | 'recent' | 'starred' | 'templates' | 'trash';
  readonly label: string;
}[] = Object.freeze([
  { id: 'all', label: 'All Boards' },
  { id: 'recent', label: 'Recent' },
  { id: 'starred', label: 'Starred' },
  { id: 'templates', label: 'Templates' },
  { id: 'trash', label: 'Recently Deleted' },
]);

export interface GallerySidebarProps {
  readonly theme: BoardsTheme;
  readonly width: number;
  readonly section: GallerySection;
  readonly boards: readonly BoardMeta[];
  readonly deletedCount: number;
  readonly folders: readonly GalleryFolderLike[];
  readonly onSelectSection: (section: GallerySection) => void;
  readonly onNewFolder: () => void;
  readonly onFolderOptions: (folder: GalleryFolderLike) => void;
  readonly onImportTboard: () => void;
}

export function GallerySidebar({
  theme,
  width,
  section,
  boards,
  deletedCount,
  folders,
  onSelectSection,
  onNewFolder,
  onFolderOptions,
  onImportTboard,
}: GallerySidebarProps) {
  const countForSection = (id: 'all' | 'recent' | 'starred' | 'templates' | 'trash') => {
    switch (id) {
      case 'all': return boards.length;
      case 'recent': return Math.min(8, boards.length);
      case 'starred': return boards.filter((b) => b.starred).length;
      case 'templates': return BOARD_TEMPLATES.length;
      case 'trash': return deletedCount;
    }
  };

  return (
    <View style={[styles.sidebar, { width, backgroundColor: theme.sidebarBg, borderRightColor: theme.divider }]}>
      <View style={styles.brandRow}>
        <View style={[styles.brandMark, { backgroundColor: theme.accent }]}>
          <Text style={styles.brandMarkText}>C</Text>
        </View>
        <View>
          <Text style={[styles.brandName, { color: theme.textPrimary }]}>Canvexa Boards</Text>
          <Text style={[styles.brandTag, { color: theme.textMuted }]}>Infinite Canvas</Text>
        </View>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} style={styles.sidebarNav}>
        <View style={styles.navGroup}>
          {GALLERY_PRIMARY_SECTIONS.map((item) => {
            const active = section === item.id;
            const count = countForSection(item.id);
            return (
              <Pressable
                key={item.id}
                onPress={() => onSelectSection(item.id)}
                testID={`gallery-section-${item.id}`}
                style={[styles.sidebarItem, active ? { backgroundColor: theme.accentSoft } : null]}
              >
                <Text style={[styles.sidebarLabel, { color: active ? theme.accent : theme.textPrimary }]} numberOfLines={1}>
                  {item.label}
                </Text>
                <Text style={[styles.sidebarCount, { color: active ? theme.accent : theme.textMuted }]}>
                  {count}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.folderHeader, { borderTopColor: theme.divider }]}>
          <Text style={[styles.folderHeaderLabel, { color: theme.textMuted }]}>FOLDERS</Text>
          <AnimatedPillButton
            onPress={onNewFolder}
            accessibilityLabel="Create new folder"
            testID="gallery-new-folder"
            style={[styles.addFolderBtn, { backgroundColor: theme.accentSoft }]}
          >
            <PlusIcon size={12} color={theme.accent} />
            <Text style={[styles.addFolderText, { color: theme.accent }]}>New</Text>
          </AnimatedPillButton>
        </View>

        <View style={styles.navGroup}>
          {folders.length === 0 ? (
            <Text style={[styles.emptyFolders, { color: theme.textMuted }]}>No folders yet</Text>
          ) : (
            folders.map((folder) => {
              const folderSection: GallerySection = `folder:${folder.id}`;
              const active = section === folderSection;
              const memberCount = boards.filter((b) => (b as { folderId?: string | null }).folderId === folder.id).length;
              return (
                <View
                  key={folder.id}
                  style={[styles.folderRow, active ? { backgroundColor: theme.accentSoft } : null]}
                >
                  <Pressable
                    onPress={() => onSelectSection(folderSection)}
                    testID={`gallery-folder-${folder.id}`}
                    style={styles.folderMain}
                  >
                    <Text style={[styles.sidebarLabel, { color: active ? theme.accent : theme.textPrimary }]} numberOfLines={1}>
                      {folder.name}
                    </Text>
                    <Text style={[styles.sidebarCount, { color: active ? theme.accent : theme.textMuted }]}>
                      {memberCount}
                    </Text>
                  </Pressable>
                  <AnimatedPillButton
                    onPress={() => onFolderOptions(folder)}
                    accessibilityLabel={`Options for folder ${folder.name}`}
                    testID={`gallery-folder-menu-${folder.id}`}
                    style={styles.folderMoreBtn}
                  >
                    <MoreDotsIcon size={13} color={theme.textMuted} />
                  </AnimatedPillButton>
                </View>
              );
            })
          )}
        </View>
      </ScrollView>

      <View style={[styles.sidebarFooter, { borderTopColor: theme.divider }]}>
        <AnimatedPillButton
          onPress={onImportTboard}
          testID="gallery-import-tboard"
          style={[styles.sidebarImportBtn, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
        >
          <Text style={[styles.sidebarImportText, { color: theme.textSecondary }]}>Import .tboard</Text>
        </AnimatedPillButton>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: {
    borderRightWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 18,
    justifyContent: 'space-between',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 6,
    marginBottom: 16,
  },
  brandMark: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandMarkText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  brandName: {
    fontSize: 15.5,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  brandTag: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  sidebarNav: {
    flex: 1,
  },
  navGroup: {
    gap: 3,
  },
  sidebarItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
  },
  sidebarLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  sidebarCount: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  folderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingTop: 12,
    paddingHorizontal: 6,
    marginBottom: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  folderHeaderLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  addFolderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  addFolderText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  emptyFolders: {
    fontSize: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  folderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    paddingLeft: 12,
    paddingRight: 4,
  },
  folderMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 9,
    gap: 6,
  },
  folderMoreBtn: {
    width: 26,
    height: 26,
  },
  sidebarFooter: {
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sidebarImportBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
  },
  sidebarImportText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
