import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  Pressable,
  FlatList,
  Alert,
  Platform,
  ScrollView,
  RefreshControl,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { ItemItem } from '../components/ItemItem';
import { ItemTypeModal } from '../components/ItemTypeModal';
import { ColorSelectorModal } from '../components/ColorSelectorModal';
import { ReorderableList, useReorderScroll } from '../components/ReorderableList';
import { Item, FilterType, ItemColor, AFAZER_CATEGORIES, AfazerCategory } from '../types';
import { fetchItems, createItem, updateItem, deleteItem as apiDeleteItem } from '../api';
import { useI18n } from '../i18n';
import { applyOrderChanges, computeReorder, sortByOrder } from '../utils/ordering';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

// Media-control look: rec / play / pause / stop. `color` tints the column headers and the web input bar's category picker;
// `dimmed` columns are drawn faded, for the categories you aren't working on.
const CATEGORY_META: Record<AfazerCategory, { icon: IoniconName; color: string; dimmed: boolean }> = {
  PRIORITY: { icon: 'ellipse', color: '#e74c3c', dimmed: false },
  ON: { icon: 'play', color: '#3498db', dimmed: false },
  OFF: { icon: 'pause', color: '#a569bd', dimmed: true },
  DEPRIORITIZED: { icon: 'square', color: '#95a5a6', dimmed: true },
};

// Web: a hidden category keeps a slot this wide (just its icon) in both the header and the columns row.
const COLLAPSED_COLUMN_WIDTH = 44;

export default function AfazerPage() {
  const { t } = useI18n();
  const [items, setItems] = useState<Item[]>([]);
  const [newItemText, setNewItemText] = useState('');
  const [filter, setFilter] = useState<FilterType>('completed');
  const [showItemTypeModal, setShowItemTypeModal] = useState(false);
  const [pendingItemText, setPendingItemText] = useState('');
  const [showFilter, setShowFilter] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Web-specific state for category and color selection
  const [selectedCategory, setSelectedCategory] = useState<string>('ON');
  const [selectedColor, setSelectedColor] = useState<string>('BLUE');
  // State to control visibility of each category column
  const [categoryVisibility, setCategoryVisibility] = useState<Record<AfazerCategory, boolean>>({
    PRIORITY: true,
    ON: true,
    OFF: false,
    DEPRIORITIZED: false,
  });
  // Web: the columns scroll area is narrower than the header by the scrollbar's width, so the
  // header is padded by the difference to keep each title over its column.
  const [headerWidth, setHeaderWidth] = useState(0);
  const [columnsRowWidth, setColumnsRowWidth] = useState(0);

  // State for color modal
  const [showColorModal, setShowColorModal] = useState(false);
  const [colorItemId, setColorItemId] = useState<string | null>(null);
  const [colorItemCurrent, setColorItemCurrent] = useState<ItemColor>('BLUE');
  // Items whose text is being edited can't be dragged
  const [editingIds, setEditingIds] = useState<Set<string>>(() => new Set());
  const { scrollAdapter, scrollProps } = useReorderScroll();

  const handleEditingChange = useCallback((id: string, editing: boolean) => {
    setEditingIds(prev => {
      const next = new Set(prev);
      if (editing) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  // `column` is a category list as displayed: open items first, then completed
  // ones. The list only lets an item move within its own part.
  const handleReorder = (column: Item[], from: number, to: number) => {
    const moved = column[from];
    const part = column.filter(item => item.completed === moved.completed);
    const offset = column.indexOf(part[0]);
    const changes = computeReorder(part, from - offset, to - offset);
    if (changes.length === 0) return;

    const updatedItems = applyOrderChanges(items, changes);
    setItems(updatedItems);
    saveItemsToCache(updatedItems);

    const changedIds = new Set(changes.map(change => change.id));
    Promise.all(updatedItems.filter(item => changedIds.has(item.id)).map(item => updateItem(item)))
      .catch(() => {
        Alert.alert(t('common.error'), t('afazer.reorderFailed'));
        loadItems();
      });
  };

  // Handler to update color
  const handleUpdateColor = async (id: string, color: ItemColor) => {
    const item = items.find(t => t.id === id);
    if (!item) return;
    const updatedItem = { ...item, color };
    try {
      const apiItem = await updateItem(updatedItem);
      const updatedItems = items.map(t => t.id === id ? apiItem : t);
      setItems(updatedItems);
      saveItemsToCache(updatedItems);
    } catch (error) {
      Alert.alert(t('common.error'), t('afazer.updateColorFailed'));
    }
  };

  useEffect(() => {
    loadItems();
  }, []);

  const loadItems = async () => {
    try {
      // Try to fetch from API
      const apiItems = await fetchItems();
      const priorityItems = apiItems.filter(i => i.category === 'PRIORITY');
      setItems(apiItems);
      await AsyncStorage.setItem('items', JSON.stringify(apiItems));
    } catch (error) {
      // If API fails, load from cache
      console.error('Error fetching from API, loading from cache:', error);
      const storedItems = await AsyncStorage.getItem('items');
      if (storedItems) {
        const parsedItems = JSON.parse(storedItems);
        const itemsWithColor = parsedItems.map((item: Item) => ({
          ...item,
          color: item.color || 'BLUE',
        }));
        setItems(itemsWithColor);
      }
    }
  };

  const saveItemsToCache = async (newItems: Item[]) => {
    try {
      await AsyncStorage.setItem('items', JSON.stringify(newItems));
    } catch (error) {
      console.error('Error saving items to cache:', error);
    }
  };

  const handleAddItem = () => {
    const text = newItemText.trim();
    if (text) {
      if (Platform.OS === 'web') {
        // On web, use the selected category and color directly
        const newItem = {
          text,
          completed: false,
          createdAt: Date.now(),
          category: selectedCategory,
          color: selectedColor,
          type: 'item',
        };
        
        (async () => {
          try {
            const created = await createItem(newItem);
            const updatedItems = [...items, created];
            setItems(updatedItems);
            saveItemsToCache(updatedItems);
            setNewItemText('');
          } catch (error) {
            Alert.alert(t('common.error'), t('afazer.createFailed'));
          }
        })();
      } else {
        // On mobile, show the type selection modal
        setPendingItemText(text);
        setShowItemTypeModal(true);
      }
    }
  };

  const handleItemTypeSelect = async (category: AfazerCategory, color:'GREEN' | 'PINK' | 'BLUE' | 'BROWN') => {
    const newItem = {
      text: pendingItemText,
      completed: false,
      createdAt: Date.now(),
      category,
      color,
      type: 'item',
    };
    try {
      const created = await createItem(newItem);
      const updatedItems = [...items, created];
      setItems(updatedItems);
      saveItemsToCache(updatedItems);
    } catch (error) {
      Alert.alert(t('common.error'), t('afazer.createFailed'));
    }
    setNewItemText('');
    setPendingItemText('');
    setShowItemTypeModal(false);
  };

  // Edit item text handler
  const handleUpdateText = async (id: string, newText: string) => {
    const item = items.find(t => t.id === id);
    if (!item) return;
    const updatedItem = { ...item, text: newText };
    try {
      const apiItem = await updateItem(updatedItem);
      const updatedItems = items.map(t => t.id === id ? apiItem : t);
      setItems(updatedItems);
      saveItemsToCache(updatedItems);
    } catch (error) {
      Alert.alert(t('common.error'), t('afazer.updateTextFailed'));
    }
  };

  const handleUpdateCategory = async (id: string, category: string) => {
    const item = items.find(t => t.id === id);
    if (!item) return;
    const updatedItem = { ...item, category };
    try {
      const apiItem = await updateItem(updatedItem);
      const updatedItems = items.map(t => t.id === id ? apiItem : t);
      setItems(updatedItems);
      saveItemsToCache(updatedItems);
    } catch (error) {
      Alert.alert(t('common.error'), t('afazer.updateCategoryFailed'));
    }
  };

  const toggleItem = async (id: string) => {
    const item = items.find(t => t.id === id);
    if (!item) return;
    const updatedItem = { ...item, completed: !item.completed };
    try {
      const apiItem = await updateItem(updatedItem);
      const updatedItems = items.map(t => t.id === id ? apiItem : t);
      setItems(updatedItems);
      saveItemsToCache(updatedItems);
    } catch (error) {
      Alert.alert(t('common.error'), t('afazer.updateFailed'));
    }
  };

  const deleteItem = (id: string) => {
    const doDelete = async () => {
      try {
        await apiDeleteItem(id);
        const updatedItems = items.filter(item => item.id !== id);
        setItems(updatedItems);
        saveItemsToCache(updatedItems);
      } catch (error) {
        Alert.alert(t('common.error'), t('afazer.deleteFailed'));
      }
    };
    if (Platform.OS === 'web') {
      if (window.confirm(t('afazer.deleteConfirm'))) {
        doDelete();
      }
    } else {
      Alert.alert(
        t('afazer.deleteTitle'),
        t('afazer.deleteConfirm'),
        [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('common.delete'), style: 'destructive', onPress: doDelete },
        ]
      );
    }
  };

  const clearCompleted = () => {
    const doClear = async () => {
      const completedItems = items.filter(item => item.completed);
      try {
        await Promise.all(completedItems.map(item => apiDeleteItem(item.id)));
        const updatedItems = items.filter(item => !item.completed);
        setItems(updatedItems);
        saveItemsToCache(updatedItems);
      } catch (error) {
        Alert.alert(t('common.error'), t('afazer.clearFailed'));
      }
    };
    if (Platform.OS === 'web') {
      if (window.confirm(t('afazer.clearConfirm'))) {
        doClear();
      }
    } else {
      Alert.alert(
        t('afazer.clearTitle'),
        t('afazer.clearConfirm'),
        [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('afazer.clear'), style: 'destructive', onPress: doClear },
        ]
      );
    }
  };

  const filteredItems = items.filter(item => {
    if (!showFilter) {
      // When filter is hidden, show all items
      return true;
    }
    const result = item.category === filter;
    if (filter === 'PRIORITY' && result) {
    }
    return result;
  });

  const getFilterCount = (filterType: FilterType) => {
    return items.filter(item => item.category === filterType).length;
  };

  // Pass isHistory=true if filter is 'completed' (history list)
  const renderItem = ({ item }: { item: Item }) => (
    <ItemItem
      item={item}
      onToggle={toggleItem}
      onDelete={deleteItem}
      onUpdateCategory={handleUpdateCategory}
      onUpdateText={handleUpdateText}
      onUpdateColor={() => {
        setColorItemId(item.id);
        setColorItemCurrent(item.color as ItemColor);
        setShowColorModal(true);
      }}
    />
  );

  const renderAllCategoriesView = () => {
    const categories = AFAZER_CATEGORIES;
    const itemsByCategory = categories.map(category => {
      // Show both completed and non-completed items in the user's custom order
      const filtered = sortByOrder(items.filter(item => item.category === category));
      // Completed items go to the end (the sort is stable, so each part keeps the custom order)
      return filtered.sort((a, b) => (a.completed ? 1 : 0) - (b.completed ? 1 : 0));
    });

    // Web: every category keeps a slot in both the header and the columns row, sized by the same
    // rule so they always line up: a visible one takes an equal share, a hidden one only its icon.
    const columnSlot = (category: AfazerCategory) =>
      categoryVisibility[category] ? { flex: 1 } : { width: COLLAPSED_COLUMN_WIDTH };
    const scrollbarInset = headerWidth && columnsRowWidth ? Math.max(0, headerWidth - columnsRowWidth) : 0;

    // Handler to toggle visibility of a category column
    const handleToggleCategoryVisibility = (category: AfazerCategory) => {
      setCategoryVisibility(prev => ({
        ...prev,
        [category]: !prev[category],
      }));
    };

    // Web-specific header with all category toggles
    const renderWebHeader = () => (
      <View
        style={[styles.webCategoriesHeader, { paddingRight: scrollbarInset }]}
        onLayout={e => setHeaderWidth(e.nativeEvent.layout.width)}
      >
        {categories.map((category, index) => {
          const isVisible = categoryVisibility[category];
          const iconName = CATEGORY_META[category].icon;
          const iconColor = CATEGORY_META[category].color;

          return (
            <Pressable
              key={category}
              accessibilityLabel={t(`categories.${category}`)}
              style={({ pressed }) => [
                styles.webCategoryHeaderItem,
                columnSlot(category),
                !isVisible && styles.webCategoryHeaderItemCollapsed,
                {
                  borderBottomWidth: isVisible ? 2 : 1,
                  borderBottomColor: isVisible ? iconColor : '#e9ecef',
                  opacity: pressed ? 0.7 : isVisible ? 1 : 0.5,
                }
              ]}
              onPress={() => handleToggleCategoryVisibility(category)}
            >
              <Ionicons name={iconName} size={16} color={iconColor} />
              {isVisible && (
                <>
                  <Text
                    numberOfLines={1}
                    style={[styles.webCategoryHeaderText, { color: iconColor }]}
                  >
                    {t(`categories.${category}`)}
                  </Text>
                  <Text style={styles.webCategoryHeaderCount}>
                    ({itemsByCategory[index].length})
                  </Text>
                  <Ionicons name="eye" size={14} color="#7f8c8d" style={{ marginLeft: 4 }} />
                </>
              )}
            </Pressable>
          );
        })}
      </View>
    );

    // Render the main content
    return (
      <View style={styles.allCategoriesContainer}>
        {Platform.OS === 'web' && renderWebHeader()}
        <ScrollView
          style={styles.allCategoriesScrollView}
          contentContainerStyle={styles.allCategoriesContent}
          {...scrollProps}
          nestedScrollEnabled={true}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={["#FF8C42"]}
            />
          }
        >
          <View
            style={styles.categoriesRow}
            onLayout={e => setColumnsRowWidth(e.nativeEvent.layout.width)}
          >
            {categories.map((category, index) => {
              if (Platform.OS === 'web' && !categoryVisibility[category]) {
                // Hidden on web: an empty, icon-wide strip under its header icon; clicking it shows the column again
                return (
                  <Pressable
                    key={category}
                    accessibilityLabel={t(`categories.${category}`)}
                    onPress={() => handleToggleCategoryVisibility(category)}
                    style={[styles.categoryColumn, styles.collapsedCategoryColumn, columnSlot(category)]}
                  />
                );
              }

              return (
                <View
                  key={category}
                  style={[
                    styles.categoryColumn,
                    Platform.OS === 'web' ? columnSlot(category) : { flex: 1 },
                    CATEGORY_META[category].dimmed && styles.dimmedCategoryColumn
                  ]}
                >
                                  {/* Category header for mobile */}
                  {Platform.OS !== 'web' && (
                    <Pressable
                      style={({ pressed }) => [
                        styles.categoryHeader,
                        CATEGORY_META[category].dimmed && styles.dimmedCategoryHeader,
                        pressed && { backgroundColor: '#f8f9fa' }
                      ]}
                      onPress={() => handleToggleCategoryVisibility(category)}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <Ionicons
                          name={CATEGORY_META[category].icon}
                          size={20}
                          color={CATEGORY_META[category].color}
                        />
                        <Text style={[
                          styles.categoryTitle,
                          CATEGORY_META[category].dimmed && styles.dimmedCategoryText,
                          { marginLeft: 12 }
                        ]}>
                          {t(`categories.${category}`)}
                        </Text>
                        <Text style={[
                          styles.categoryCount,
                          CATEGORY_META[category].dimmed && styles.dimmedCategoryText
                        ]}>
                          ({itemsByCategory[index].length})
                        </Text>
                      </View>
                      <Ionicons
                        name={categoryVisibility[category] ? 'chevron-up' : 'chevron-down'}
                        size={20}
                        color="#95a5a6"
                      />
                    </Pressable>
                  )}
                  
                  {/* Items list */}
                  <View style={[styles.categoryItemsContainer, { display: categoryVisibility[category] ? 'flex' : 'none' }]}>
                    <ReorderableList
                      data={itemsByCategory[index]}
                      keyExtractor={item => item.id}
                      getGroup={item => (item.completed ? 'completed' : 'open')}
                      isDragDisabled={item => editingIds.has(item.id)}
                      onReorder={(from, to) => handleReorder(itemsByCategory[index], from, to)}
                      scrollAdapter={scrollAdapter}
                      renderItem={item => (
                        <ItemItem
                          item={item}
                          onToggle={toggleItem}
                          onDelete={deleteItem}
                          onUpdateCategory={handleUpdateCategory}
                          onUpdateText={handleUpdateText}
                          onEditingChange={handleEditingChange}
                          onUpdateColor={() => {
                            setColorItemId(item.id);
                            setColorItemCurrent(item.color as ItemColor);
                            setShowColorModal(true);
                          }}
                        />
                      )}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        </ScrollView>
      </View>
    );
  };

  // Add onRefresh handler for pull-to-refresh
  const onRefresh = async () => {
    setRefreshing(true);
    await loadItems();
    setRefreshing(false);
  };

  const renderItemInput = () => (
    <View style={styles.inputContainer}>
      <TextInput
        style={[styles.input, { flex: 2, marginRight: 8 }]}
        placeholder={t('afazer.addPlaceholder')}
        value={newItemText}
        onChangeText={setNewItemText}
        onSubmitEditing={handleAddItem}
        returnKeyType="done"
      />
      
      {Platform.OS === 'web' ? (
        <View style={styles.webControlsContainer}>
          {/* Category Selection */}
          <View style={styles.selectionGroup}>
            <Text style={styles.selectionLabel}>{t('afazer.category')}</Text>
            <View style={styles.checkboxGroup}>
              {AFAZER_CATEGORIES.map((category) => {
                const isSelected = selectedCategory === category;
                const iconName = CATEGORY_META[category].icon;
                const iconColor = isSelected ? 'white' : CATEGORY_META[category].color;

                return (
                  <Pressable
                    key={category}
                    style={({ pressed }) => ({
                      ...styles.categoryOption,
                      ...(isSelected ? styles[`${category}Selected` as keyof typeof styles] : {}),
                      ...(pressed ? { opacity: 0.8, transform: [{ scale: 0.95 }] } : {}),
                      borderWidth: isSelected ? 2 : 1,
                      borderColor: isSelected ? 'rgba(0,0,0,0.1)' : 'rgba(0,0,0,0.1)',
                      boxShadow: isSelected ? `0 2px 4px ${iconColor}4D` : 'none',
                      elevation: isSelected ? 3 : 0,
                    })}
                    onPress={() => setSelectedCategory(category)}
                  >
                    <Ionicons 
                      name={iconName}
                      size={16} 
                      color={iconColor}
                      style={{
                        opacity: isSelected ? 1 : 0.8,
                        transform: [{ scale: isSelected ? 1.2 : 1 }]
                      }}
                    />
                  </Pressable>
                );
              })}
            </View>
          </View>
          
          {/* Color Selection */}
          <View style={styles.selectionGroup}>
            <Text style={styles.selectionLabel}>{t('afazer.color')}</Text>
            <View style={styles.checkboxGroup}>
              {[
                { id: 'BLUE', color: '#3498db' },
                { id: 'GREEN', color: '#2ecc71' },
                { id: 'PINK', color: '#e84393' },
                { id: 'BROWN', color: '#8B4513' }
              ].map((item) => (
                <Pressable
                  key={item.id}
                  style={({ pressed }) => ({
                    ...styles.colorOption,
                    backgroundColor: selectedColor === item.id ? item.color : `${item.color}33`,
                    ...(selectedColor === item.id ? styles[`${item.id}ColorSelected` as keyof typeof styles] : {}),
                    ...(pressed ? { opacity: 0.7 } : {}),
                  })}
                  onPress={() => setSelectedColor(item.id as 'GREEN' | 'PINK' | 'BLUE' | 'BROWN')}
                >
                  {selectedColor === item.id && (
                    <Ionicons name="checkmark" size={16} color="white" />
                  )}
                </Pressable>
              ))}
            </View>
          </View>
        </View>
      ) : null}
      
      <Pressable 
        style={({ pressed }) => [
          styles.addButton, 
          { marginLeft: 8 },
          pressed && { opacity: 0.8, transform: [{ scale: 0.95 }] }
        ]} 
        onPress={handleAddItem}
      >
        <Ionicons name="add" size={26} color="white" />
      </Pressable>
    </View>
  );

  const renderPage = () => {
    return (
      <>
        {renderItemInput()}
        {renderAllCategoriesView()}
      </>
    );
  };

  return (
    <>
    {renderPage()}
    <ItemTypeModal
          visible={showItemTypeModal}
          onClose={() => {
            setShowItemTypeModal(false);
            setPendingItemText('');
          }}
          onSelectType={handleItemTypeSelect}
        />
    <ColorSelectorModal
      visible={showColorModal}
      onClose={() => setShowColorModal(false)}
      onSelectColor={(color) => {
        if (colorItemId) handleUpdateColor(colorItemId, color);
        setShowColorModal(false);
      }}
      currentColor={colorItemCurrent}
    />
    </>);
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1a1a1a',
  },
  header: {
    ...(Platform.OS === 'web' ? {
      height: 100,
      paddingHorizontal: 20,
      justifyContent: 'center',
      alignItems: 'center',
    } : {
      paddingTop: 40,
      paddingBottom: 15,
      paddingHorizontal: 20,
    }),
    backgroundColor: '#FF6B35',
    borderBottomWidth: 1,
    borderBottomColor: '#333',
  },
  title: {
    fontSize: Platform.OS === 'web' ? 48 : 32,
    fontWeight: 'bold',
    color: 'white',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 16,
    color: '#aaa',
    textAlign: 'center',
    marginTop: 5,
  },
  inputContainer: {
    flexDirection: 'row',
    padding: 20,
    backgroundColor: '#252525',
    borderBottomWidth: 0,
    ...Platform.select({
      web: {
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 12,
        paddingVertical: 20,
        paddingHorizontal: 24,
        minHeight: 90,
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3)',
      },
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.3,
        shadowRadius: 8,
      },
      android: {
        elevation: 3,
      },
    }),
  },
  input: {
    flex: 1,
    height: 52,
    borderWidth: 2,
    borderColor: '#444',
    borderRadius: 26,
    paddingHorizontal: 22,
    fontSize: 16,
    backgroundColor: '#2a2a2a',
    color: '#fff',
    ...Platform.select({
      web: {
        height: 52,
        minWidth: 220,
        transition: 'all 0.2s ease',
        outlineWidth: 0,
      },
    }),
  },
  addButton: {
    width: 52,
    height: 52,
    backgroundColor: '#444',
    borderRadius: 26,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 12,
    ...Platform.select({
      web: {
        boxShadow: '0 4px 12px rgba(68, 68, 68, 0.4)',
        transition: 'all 0.2s ease',
        cursor: 'pointer',
      },
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 8,
      },
      android: {
        elevation: 4,
      },
    }),
  },
  // Web Controls
  webControlsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    flexShrink: 1,
    minWidth: 0,
    alignItems: 'center',
    columnGap: 24,
    rowGap: 8,
    margin: 0,
    paddingVertical: 4,
    paddingHorizontal: 0,
  },
  selectionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 0,
    gap: 8,
  },
  selectionLabel: {
    fontSize: 13,
    color: '#aaa',
    marginRight: 10,
    fontWeight: '600',
  },
  checkboxGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  categoryOption: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    marginHorizontal: 2,
    backgroundColor: '#2a2a2a',
    borderWidth: 2,
    borderColor: '#444',
    ...Platform.select({
      web: {
        transition: 'all 0.2s ease',
        cursor: 'pointer',
      },
    }),
  },
  colorOption: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    marginHorizontal: 2,
    backgroundColor: '#2a2a2a',
    borderWidth: 2,
    borderColor: '#444',
    ...Platform.select({
      web: {
        transition: 'all 0.2s ease',
        cursor: 'pointer',
      },
    }),
  },
  // Category selected states
  PRIORITYSelected: {
    backgroundColor: '#e74c3c',
    transform: [{ scale: 1.15 }],
    borderColor: '#c0392b',
    ...Platform.select({
      web: {
        boxShadow: '0 4px 12px rgba(231, 76, 60, 0.4)',
      },
      ios: {
        shadowColor: '#e74c3c',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.4,
        shadowRadius: 8,
      },
      android: {
        elevation: 6,
      },
    }),
  },
  ONSelected: {
    backgroundColor: '#3498db',
    transform: [{ scale: 1.15 }],
    borderColor: '#2980b9',
    ...Platform.select({
      web: {
        boxShadow: '0 4px 12px rgba(52, 152, 219, 0.4)',
      },
      ios: {
        shadowColor: '#3498db',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.4,
        shadowRadius: 8,
      },
      android: {
        elevation: 6,
      },
    }),
  },
  OFFSelected: {
    backgroundColor: '#a569bd',
    transform: [{ scale: 1.15 }],
    borderColor: '#8e44ad',
    ...Platform.select({
      web: {
        boxShadow: '0 4px 12px rgba(165, 105, 189, 0.4)',
      },
      ios: {
        shadowColor: '#a569bd',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.4,
        shadowRadius: 8,
      },
      android: {
        elevation: 6,
      },
    }),
  },
  DEPRIORITIZEDSelected: {
    backgroundColor: '#95a5a6',
    transform: [{ scale: 1.15 }],
    borderColor: '#7f8c8d',
    ...Platform.select({
      web: {
        boxShadow: '0 4px 12px rgba(149, 165, 166, 0.4)',
      },
      ios: {
        shadowColor: '#95a5a6',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.4,
        shadowRadius: 8,
      },
      android: {
        elevation: 6,
      },
    }),
  },
  // Color selected states
  blueColorSelected: {
    backgroundColor: '#3498db',
    borderColor: '#2980b9',
  },
  greenColorSelected: {
    backgroundColor: '#2ecc71',
    borderColor: '#27ae60',
  },
  pinkColorSelected: {
    backgroundColor: '#e84393',
    borderColor: '#fd79a8',
  },
  brownColorSelected: {
    backgroundColor: '#8B4513',
    borderColor: '#654321',
  },
  filterToggleContainer: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: '#252525',
    borderBottomWidth: 0,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.3)',
      },
    }),
  },
  filterToggleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 24,
    backgroundColor: '#333',
    borderWidth: 2,
    borderColor: '#FF6B35',
    alignSelf: 'center',
    ...Platform.select({
      web: {
        transition: 'all 0.2s ease',
        cursor: 'pointer',
        boxShadow: '0 2px 6px rgba(255, 107, 53, 0.3)',
      },
    }),
  },
  filterToggleText: {
    color: '#FF6B35',
    fontSize: 15,
    fontWeight: '600',
    marginLeft: 8,
    letterSpacing: 0.3,
  },
  filterContainer: {
    paddingHorizontal: 20,
    paddingVertical: 15,
    backgroundColor: '#252525',
    borderBottomWidth: 1,
    borderBottomColor: '#333',
  },
  filterTabsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  filterTab: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
    minWidth: 80,
    justifyContent: 'center',
  },
  activeFilterTab: {
    backgroundColor: '#FF6B35',
  },
  filterText: {
    fontSize: 12,
    color: '#aaa',
    fontWeight: '500',
    marginLeft: 4,
  },
  activeFilterText: {
    color: 'white',
  },
  filterIcon: {
    marginRight: 4,
  },
  itemList: {
    flex: 1,
    paddingHorizontal: 20,
  },
  allCategoriesContainer: {
    flex: 1,
    backgroundColor: '#1a1a1a',
  },
  allCategoriesScrollView: {
    flex: 1,
  },
  allCategoriesContent: {
    paddingBottom: 20,
    ...(Platform.OS === 'web' ? { minHeight: '100%' } : {}),
  },
  // Categories header - different styles for web and mobile
  webCategoriesHeader: {
    display: 'flex',
    flexDirection: Platform.OS === 'web' ? 'row' : 'column',
    borderBottomWidth: 0,
    backgroundColor: '#252525',
    // No horizontal padding: the cells' margins must match the columns' below
    ...Platform.select({
      web: {
        boxShadow: '0 2px 6px rgba(0, 0, 0, 0.3)',
      },
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.3,
        shadowRadius: 4,
      },
      android: {
        elevation: 2,
      },
    }),
  },
  webCategoryHeaderItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: Platform.OS === 'web' ? 'center' : 'space-between',
    paddingVertical: 16,
    paddingHorizontal: Platform.OS === 'web' ? 12 : 20,
    marginHorizontal: Platform.OS === 'web' ? 4 : 0,
    borderBottomWidth: Platform.OS === 'web' ? 0 : 1,
    borderBottomColor: '#333',
    borderRadius: Platform.OS === 'web' ? 8 : 0,
    ...Platform.select({
      web: {
        transition: 'all 0.2s ease',
        cursor: 'pointer',
      },
    }),
  },
  webCategoryHeaderItemCollapsed: {
    paddingHorizontal: 0,
  },
  webCategoryHeaderText: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: '700',
    marginLeft: 8,
    letterSpacing: 0.3,
    color: '#fff',
  },
  webCategoryHeaderCount: {
    fontSize: 13,
    color: '#888',
    marginLeft: 6,
    fontWeight: '600',
    backgroundColor: '#333',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  categoriesRow: {
    flexDirection: Platform.OS === 'web' ? 'row' : 'column',
    alignItems: Platform.OS === 'web' ? 'flex-start' : 'stretch',
    flex: 1,
  },
  categoryColumn: {
    ...(Platform.OS === 'web' 
      ? { 
          height: '100%',
          paddingHorizontal: 10,
          backgroundColor: '#252525',
          marginHorizontal: 4,
          borderRadius: 8,
          ...Platform.select({
            web: {
              boxShadow: '0 1px 3px rgba(0, 0, 0, 0.3)',
            },
          }),
        } 
      : {
          width: '100%',
          marginBottom: 0,
          paddingHorizontal: 0,
          borderBottomWidth: 1,
          borderBottomColor: '#333',
          backgroundColor: '#1e1e1e',
        }
    ),
  },
  categoryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 18,
    width: '100%',
    backgroundColor: '#252525',
    borderBottomWidth: 0,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.3)',
      },
    }),
  },
  categoryItemsContainer: {
    paddingHorizontal: Platform.OS === 'web' ? 12 : 14,
    paddingTop: Platform.OS === 'web' ? 8 : 10,
    paddingBottom: Platform.OS === 'web' ? 12 : 14,
  },
  categoryTitle: {
    fontSize: Platform.OS === 'web' ? 18 : 22,
    fontWeight: '800',
    color: '#fff',
    marginLeft: 10,
    letterSpacing: 0.5,
  },
  categoryCount: {
    fontSize: Platform.OS === 'web' ? 13 : 15,
    color: '#888',
    marginLeft: 8,
    fontWeight: '600',
    backgroundColor: '#333',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  clearButton: {
    margin: 20,
    padding: 16,
    backgroundColor: '#ff6b6b',
    borderRadius: 12,
    alignItems: 'center',
    ...Platform.select({
      web: {
        boxShadow: '0 4px 12px rgba(255, 107, 107, 0.4)',
        transition: 'all 0.2s ease',
        cursor: 'pointer',
      },
      ios: {
        shadowColor: '#ff6b6b',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 8,
      },
      android: {
        elevation: 4,
      },
    }),
  },
  clearButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  dimmedCategoryColumn: {
    opacity: 0.7,  // Make the entire column more transparent
  },
  collapsedCategoryColumn: {
    paddingHorizontal: 0,
    opacity: 0.5,
    ...Platform.select({
      web: {
        cursor: 'pointer',
      },
    }),
  },
  dimmedCategoryHeader: {
    opacity: 0.7,  // Make the header match the column transparency
  },
  dimmedCategoryText: {
    color: '#95a5a6',  // Use a lighter gray for the text
  },
});
