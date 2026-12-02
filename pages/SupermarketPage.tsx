import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  Pressable,
  Alert,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  RefreshControl,
  Modal,
  ScrollView,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
// SupermarketItem will be a copy of ItemItem but for supermarket
// We'll create it after this step
import { fetchSupermarkets, createSupermarket, updateSupermarket, deleteSupermarket } from '../api';
import { useI18n } from '../i18n';
import { ReorderableList, useReorderScroll } from '../components/ReorderableList';
import { applyOrderChanges, computeReorder, sortByOrder } from '../utils/ordering';

export interface Supermarket {
  id: string;
  text: string;
  completed: boolean;
  createdAt: number;
  category: string;
  color: string;
  type: string;
  dynamics?: {
    quantity?: number;
    unit?: string;
    price?: number;
    notes?: string;
    order?: number; // custom drag-and-drop position (see utils/ordering.ts)
  };
  // Keep these for backward compatibility
  quantity?: number;
  unit?: string;
  price?: number;
  notes?: string;
}

type SupermarketPageProps = {
  onBack?: () => void;
};

export default function SupermarketPage({ onBack }: SupermarketPageProps) {
  const { t } = useI18n();
  const backPressRef = useRef(false);
  const [showItemModal, setShowItemModal] = useState(false);

  const handleBackPress = () => {
    if (backPressRef.current) return;
    backPressRef.current = true;
    if (onBack) onBack();
    setTimeout(() => {
      backPressRef.current = false;
    }, 1000); // 1 second debounce
  };

  const openNewItemModal = () => {
    if (Platform.OS !== 'web') {
      setShowItemModal(true);
    }
  };

  const closeNewItemModal = () => {
    setShowItemModal(false);
  };

  const handleAddItem = () => {
    if (Platform.OS === 'web') {
      handleAddSupermarket();
    } else {
      handleAddSupermarket();
      closeNewItemModal();
    }
  };
  const [supermarkets, setSupermarkets] = useState<Supermarket[]>([]);
  const [newSupermarketText, setNewSupermarketText] = useState('');
  const [newQuantity, setNewQuantity] = useState('');
  const [newUnit, setNewUnit] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [editQuantity, setEditQuantity] = useState('');
  const [editUnit, setEditUnit] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const { scrollAdapter, scrollProps } = useReorderScroll();

  useEffect(() => {
    loadSupermarkets();
  }, []);

  const sortedSupermarkets = sortByOrder(supermarkets);

  const handleReorder = (from: number, to: number) => {
    const changes = computeReorder(sortedSupermarkets, from, to);
    if (changes.length === 0) return;

    const updated = applyOrderChanges(supermarkets, changes);
    setSupermarkets(updated);
    saveSupermarketsToCache(updated);

    const changedIds = new Set(changes.map(change => change.id));
    Promise.all(updated.filter(s => changedIds.has(s.id)).map(s => updateSupermarket(s)))
      .catch(() => {
        Alert.alert(t('common.error'), t('supermarket.reorderFailed'));
        loadSupermarkets();
      });
  };

  const loadSupermarkets = async () => {
    try {
      const apiSupermarkets = await fetchSupermarkets();
      setSupermarkets(apiSupermarkets);
      await AsyncStorage.setItem('supermarkets', JSON.stringify(apiSupermarkets));
    } catch (error) {
      const stored = await AsyncStorage.getItem('supermarkets');
      if (stored) setSupermarkets(JSON.parse(stored));
    }
  };

  const saveSupermarketsToCache = async (newSupermarkets: Supermarket[]) => {
    try {
      await AsyncStorage.setItem('supermarkets', JSON.stringify(newSupermarkets));
    } catch {}
  };

  const handleAddSupermarket = async () => {
    if (!newSupermarketText.trim()) return;
    const newSupermarket = {
      text: newSupermarketText.trim(),
      completed: false,
      createdAt: Date.now(),
      type: 'supermarket',
      category: 'SUPERMARKET',
      color: 'BLUE',
      dynamics: {
        quantity: newQuantity ? Number(newQuantity) : undefined,
        unit: newUnit || undefined,
        price: newPrice ? Number(newPrice) : undefined,
        notes: newNotes || undefined,
      },
    };
    try {
      const created = await createSupermarket(newSupermarket);
      const updated = [...supermarkets, created];
      setSupermarkets(updated);
      saveSupermarketsToCache(updated);
    } catch (e) {
      Alert.alert(t('common.error'), t('supermarket.createFailed'));
    }
    setNewSupermarketText('');
    setNewQuantity('');
    setNewUnit('');
    setNewPrice('');
    setNewNotes('');
  };

  const toggleSupermarket = async (id: string) => {
    const item = supermarkets.find(s => s.id === id);
    if (!item) return;
    const updated = { ...item, completed: !item.completed };
    try {
      const apiItem = await updateSupermarket(updated);
      const updatedList = supermarkets.map(s => s.id === id ? apiItem : s);
      setSupermarkets(updatedList);
      saveSupermarketsToCache(updatedList);
    } catch {
      Alert.alert(t('common.error'), t('supermarket.updateFailed'));
    }
  };

  const deleteSupermarketItem = async (id: string) => {
    try {
      await deleteSupermarket(id);
      const updated = supermarkets.filter(s => s.id !== id);
      setSupermarkets(updated);
      saveSupermarketsToCache(updated);
    } catch {
      Alert.alert(t('common.error'), t('supermarket.deleteFailed'));
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadSupermarkets();
    setRefreshing(false);
  };

  const renderSupermarket = ({ item }: { item: Supermarket }) => {
    const isEditing = editingId === item.id;
    const quantity = item.dynamics?.quantity ?? item.quantity;
    const unit = item.dynamics?.unit ?? item.unit;
    const price = item.dynamics?.price ?? item.price;
    const notes = item.dynamics?.notes ?? item.notes;
    
    return (
      <View style={styles.itemContainer}>
        <Pressable onPress={() => toggleSupermarket(item.id)}>
          <Ionicons
            name={item.completed ? 'checkbox' : 'square-outline'}
            size={24}
            color={item.completed ? '#4CAF50' : '#ccc'}
          />
        </Pressable>
        {isEditing ? (
          <View style={{ flex: 1, flexDirection: 'column', marginLeft: 12, pointerEvents: 'box-none' }}>
            <TextInput
              style={[styles.itemText, { backgroundColor: '#333', borderWidth: 1, borderColor: '#444', borderRadius: 6, paddingHorizontal: 8, color: '#fff' }]}
              value={editText}
              onChangeText={setEditText}
              autoFocus
              placeholder={t('supermarket.name')}
            />
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
              <TextInput
                style={[styles.itemText, { flex: 1, backgroundColor: '#333', borderWidth: 1, borderColor: '#444', borderRadius: 6, paddingHorizontal: 8, color: '#fff' }]}
                value={editQuantity}
                onChangeText={setEditQuantity}
                placeholder={t('supermarket.quantity')}
                keyboardType="numeric"
              />
              <TextInput
                style={[styles.itemText, { flex: 1, backgroundColor: '#333', borderWidth: 1, borderColor: '#444', borderRadius: 6, paddingHorizontal: 8, color: '#fff' }]}
                value={editUnit}
                onChangeText={setEditUnit}
                placeholder={t('supermarket.unit')}
              />
              <TextInput
                style={[styles.itemText, { flex: 1, backgroundColor: '#333', borderWidth: 1, borderColor: '#444', borderRadius: 6, paddingHorizontal: 8, color: '#fff' }]}
                value={editPrice}
                onChangeText={setEditPrice}
                placeholder={t('supermarket.price')}
                keyboardType="numeric"
              />
            </View>
            <TextInput
              style={[styles.itemText, { backgroundColor: '#333', borderWidth: 1, borderColor: '#444', borderRadius: 6, paddingHorizontal: 8, marginTop: 6, color: '#fff' }]}
              value={editNotes}
              onChangeText={setEditNotes}
              placeholder={t('common.notes')}
            />
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
              <Pressable
                style={[styles.addButton, { backgroundColor: '#4CAF50', width: 40, height: 40 }]}
                onPress={async () => {
                  try {
                    const updatedSupermarket = {
                      id: item.id,
                      text: editText.trim(),
                      completed: item.completed,
                      createdAt: item.createdAt,
                      type: 'supermarket',
                      category: 'SUPERMARKET',
                      color: 'BLUE',
                      dynamics: {
                        quantity: editQuantity ? Number(editQuantity) : undefined,
                        unit: editUnit || undefined,
                        price: editPrice ? Number(editPrice) : undefined,
                        notes: editNotes || undefined,
                        order: item.dynamics?.order,
                      },
                    };
                    const apiItem = await updateSupermarket(updatedSupermarket);
                    const updatedList = supermarkets.map(s => s.id === item.id ? apiItem : s);
                    setSupermarkets(updatedList);
                    saveSupermarketsToCache(updatedList);
                  } catch {
                    Alert.alert(t('common.error'), t('supermarket.updateFailed'));
                  }
                  setEditingId(null);
                }}
              >
                <Ionicons name="checkmark" size={20} color="white" />
              </Pressable>
              <Pressable
                style={[styles.addButton, { backgroundColor: '#ff6b6b', width: 40, height: 40 }]}
                onPress={() => {
                  setEditText(item.text);
                  setEditQuantity(quantity ? String(quantity) : '');
                  setEditUnit(unit || '');
                  setEditPrice(price ? String(price) : '');
                  setEditNotes(notes || '');
                  setEditingId(null);
                }}
              >
                <Ionicons name="close" size={20} color="white" />
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable
            style={{ flex: 1 }}
            onPress={() => {
              if (!item.completed) {
                setEditingId(item.id);
                setEditText(item.text);
                setEditQuantity(quantity ? String(quantity) : '');
                setEditUnit(unit || '');
                setEditPrice(price ? String(price) : '');
                setEditNotes(notes || '');
              }
            }}
            disabled={item.completed}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.itemText, item.completed && styles.completedText]}>{item.text}</Text>
              {(quantity !== undefined || item.quantity !== undefined) ? (
                <Text style={{ marginLeft: 12, marginRight: 8, color: '#888' }}>
                  {t('supermarket.qtyLabel', { qty: String(quantity), unit: unit || '' })}
                </Text>
              ) : null}
              {(price !== undefined || item.price !== undefined) ? (
                <Text style={{ marginLeft: 12, marginRight: 8, color: '#888' }}>
                  {t('supermarket.unitPrice', { price: Number(price).toFixed(2) })}
                </Text>
              ) : null}
              {notes?.trim() ? (
                <Text style={{ marginLeft: 12, color: '#888', marginTop: 4 }}>
                  {notes.trim()}
                </Text>
              ) : null}
            </View>
          </Pressable>
        )}
        <Pressable
          onPress={() => {
            if (Platform.OS === 'web') {
              if (window.confirm(t('supermarket.deleteConfirm'))) {
                deleteSupermarketItem(item.id);
              }
            } else {
              Alert.alert(
                t('supermarket.deleteTitle'),
                t('supermarket.deleteConfirm'),
                [
                  { text: t('common.cancel'), style: 'cancel' },
                  { text: t('common.delete'), style: 'destructive', onPress: () => deleteSupermarketItem(item.id) },
                ],
                { cancelable: true }
              );
            }
          }}
        >
          <Ionicons name="trash" size={20} color="#ff6b6b" />
        </Pressable>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <StatusBar barStyle="dark-content" backgroundColor="#f8f9fa" />
      <View style={styles.inputContainer}>
        <TextInput
          style={[styles.input, Platform.OS === 'web' && { flex: 2, marginRight: 8 }]}
          placeholder={t('supermarket.addPlaceholder')}
          value={newSupermarketText}
          onChangeText={setNewSupermarketText}
          onSubmitEditing={Platform.OS === 'web' ? handleAddSupermarket : undefined}
          onFocus={Platform.OS !== 'web' ? openNewItemModal : undefined}
          returnKeyType="done"
        />
        
        {Platform.OS === 'web' ? (
          <>
            <TextInput
              style={[styles.input, { width: 80, marginRight: 8 }]}
              placeholder={t('supermarket.qty')}
              value={newQuantity}
              onChangeText={setNewQuantity}
              keyboardType="numeric"
            />
            <TextInput
              style={[styles.input, { width: 80, marginRight: 8 }]}
              placeholder={t('supermarket.unit')}
              value={newUnit}
              onChangeText={setNewUnit}
            />
            <TextInput
              style={[styles.input, { width: 100, marginRight: 8 }]}
              placeholder={t('supermarket.price')}
              value={newPrice}
              onChangeText={setNewPrice}
              keyboardType="numeric"
            />
            <TextInput
              style={[styles.input, { flex: 1, marginRight: 8 }]}
              placeholder={t('common.notes')}
              value={newNotes}
              onChangeText={setNewNotes}
            />
            <Pressable 
              style={[styles.addButton, { marginLeft: 8 }]}
              onPress={handleAddItem}
            >
              <Ionicons name="add" size={24} color="white" />
            </Pressable>
          </>
        ) : (
          <Pressable 
            style={[styles.addButton, { marginLeft: 8 }]}
            onPress={openNewItemModal}
          >
            <Ionicons name="add" size={24} color="white" />
          </Pressable>
        )}
      </View>

      {/* New Item Modal for Mobile */}
      <Modal
        visible={showItemModal}
        animationType="slide"
        transparent={true}
        onRequestClose={closeNewItemModal}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{t('supermarket.addNewItem')}</Text>
              <Pressable onPress={closeNewItemModal}>
                <Ionicons name="close" size={24} color="#FF8C42" />
              </Pressable>
            </View>
            
            <ScrollView style={styles.modalBody}>
              <View style={styles.formGroup}>
                <Text style={styles.label}>{t('supermarket.itemName')}</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder={t('supermarket.enterItemName')}
                  value={newSupermarketText}
                  onChangeText={setNewSupermarketText}
                  autoFocus
                />
              </View>
              
              <View style={styles.formRow}>
                <View style={[styles.formGroup, { flex: 1, marginRight: 8 }]}>
                  <Text style={styles.label}>{t('supermarket.quantity')}</Text>
                  <TextInput
                    style={styles.modalInput}
                    placeholder="1"
                    value={newQuantity}
                    onChangeText={setNewQuantity}
                    keyboardType="numeric"
                  />
                </View>
                
                <View style={[styles.formGroup, { flex: 1 }]}>
                  <Text style={styles.label}>{t('supermarket.unit')}</Text>
                  <TextInput
                    style={styles.modalInput}
                    placeholder={t('supermarket.unitPlaceholder')}
                    value={newUnit}
                    onChangeText={setNewUnit}
                  />
                </View>
              </View>
              
              <View style={styles.formGroup}>
                <Text style={styles.label}>{t('supermarket.priceOptional')}</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="0.00"
                  value={newPrice}
                  onChangeText={setNewPrice}
                  keyboardType="numeric"
                />
              </View>
              
              <View style={styles.formGroup}>
                <Text style={styles.label}>{t('common.notesOptional')}</Text>
                <TextInput
                  style={[styles.modalInput, { height: 80, textAlignVertical: 'top', paddingTop: 10 }]}
                  placeholder={t('common.additionalNotes')}
                  value={newNotes}
                  onChangeText={setNewNotes}
                  multiline
                />
              </View>
            </ScrollView>
            
            <View style={styles.modalFooter}>
              <Pressable 
                style={[styles.button, styles.cancelButton]} 
                onPress={closeNewItemModal}
              >
                <Text style={styles.cancelButtonText}>{t('common.cancel')}</Text>
              </Pressable>
              <Pressable
                style={[styles.button, styles.saveButton]}
                onPress={handleAddItem}
              >
                <Text style={styles.saveButtonText}>{t('supermarket.addItem')}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <ScrollView
        style={styles.list}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        {...scrollProps}
      >
        <ReorderableList
          data={sortedSupermarkets}
          keyExtractor={item => item.id}
          isDragDisabled={item => item.id === editingId}
          onReorder={handleReorder}
          scrollAdapter={scrollAdapter}
          renderItem={item => renderSupermarket({ item })}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  // Modal Styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#1e1e1e',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '80%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#333',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#fff',
  },
  modalBody: {
    padding: 20,
  },
  formGroup: {
    marginBottom: 20,
  },
  formRow: {
    flexDirection: 'row',
    marginHorizontal: -4,
  },
  label: {
    fontSize: 14,
    color: '#aaa',
    marginBottom: 8,
    fontWeight: '500',
  },
  modalInput: {
    borderWidth: 1,
    borderColor: '#444',
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    backgroundColor: '#2a2a2a',
    color: '#fff',
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 20,
    borderTopWidth: 1,
    borderTopColor: '#333',
  },
  button: {
    flex: 1,
    padding: 15,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelButton: {
    backgroundColor: '#2a2a2a',
    marginRight: 10,
  },
  saveButton: {
    backgroundColor: '#FF6B35',
  },
  cancelButtonText: {
    color: '#aaa',
    fontWeight: '600',
  },
  saveButtonText: {
    color: 'white',
    fontWeight: '600',
  },
  
  // Existing styles
  container: {
    flex: 1,
    backgroundColor: '#1a1a1a',
  },
  header: {
    display: 'none',
  },
  title: {
    display: 'none',
  },
  inputContainer: {
    flexDirection: 'row',
    padding: 20,
    backgroundColor: '#252525',
    borderBottomWidth: 1,
    borderBottomColor: '#333',
    ...Platform.select({
      web: {
        flexWrap: 'wrap',
        rowGap: 10,
        alignItems: 'center',
      },
    }),
  },
  input: {
    flex: 1,
    height: 50,
    borderWidth: 1,
    borderColor: '#444',
    borderRadius: 25,
    paddingHorizontal: 20,
    fontSize: 16,
    backgroundColor: '#2a2a2a',
    color: '#fff',
  },
  addButton: {
    width: 50,
    height: 50,
    backgroundColor: '#444',
    borderRadius: 25,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 10,
  },
  list: {
    flex: 1,
    paddingTop: 10,
    paddingHorizontal: 20,
  },
  itemContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#252525',
    borderRadius: 10,
    padding: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#333',
    // Deprecated shadow* props replaced by boxShadow for web
    ...(Platform.OS === 'web'
      ? {
          boxShadow: '0px 2px 4px rgba(0,0,0,0.3)',
          // Draggable (see ReorderableList). RN's types only know 'auto' | 'pointer'.
          ...({ cursor: 'grab' } as object),
        }
      : {
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.3,
          shadowRadius: 4,
        }),
    elevation: 2,
  },
  itemText: {
    flex: 1,
    fontSize: 16,
    color: '#e0e0e0',
    marginLeft: 12,
  },
  completedText: {
    textDecorationLine: 'line-through',
    color: '#666',
  },
});
