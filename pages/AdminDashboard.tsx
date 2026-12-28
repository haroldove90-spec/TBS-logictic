import React, { useState, useEffect, useRef } from 'react';
import { TRIP_STAGES, MOCK_OPERATORS } from '../constants';
import { Trip, TripStatus, EvidenceStatus, Evidence, LocationReport, TripDestination, ExpenseRecord, Unit, Operator, ClientRoute } from '../types';
import { supabase } from '../supabaseClient';
import { sendPushNotification, playSound, createTripEvent, buildFullTripEventLog, formatFullDateTime, getStageFormattedDate } from '../utils';
import { ClientsModule } from '../components/ClientsModule';
import { Siren, Search, Filter, CheckCircle, Clock, MapPin, Truck, AlertTriangle, Plus, X, Users, Save, Eye, ChevronRight, FileText, Link, ThumbsUp, ThumbsDown, Camera, AlertCircle, Folder, Download, ZoomIn, Image as ImageIcon, Archive, Map, Fuel, Loader, FileWarning, Paperclip, Check, Trash2, Navigation, Circle, CheckCircle2, Dot, Share2, Calendar, Building2, MessageSquare, Wallet, Wrench, Briefcase, FileJson, Hash, Gauge, Box, CreditCard, Pencil, UserCog, User, Lock, FileBadge, EyeOff, DollarSign, Database, ExternalLink, Copy, FileSpreadsheet } from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  exportBitacorasExcel,
  exportBitacorasPDF,
  exportHistoryExcel,
  exportHistoryPDF,
  exportFleetExcel,
  exportFleetPDF,
  exportOperatorsExcel,
  exportOperatorsPDF,
  exportExpensesExcel,
  exportExpensesPDF,
  exportMasterDatabaseExcel,
  exportMasterDatabasePDF,
  exportTripAssignmentPDF,
  SAMPLE_CLIENT_ROUTES,
  buildMasterDatabaseRows,
  MASTER_DB_COLUMNS,
  MASTER_DB_CURRENCY_COLS,
  MASTER_DB_BLUE_HEADERS,
  MASTER_DB_RED_HEADERS,
  formatAccountingMXN,
  extractFlatExpenses,
  FlatExpenseRow,
  getDateRange,
  filterByDateRange,
  DateFilterMode,
  DateRangeResult
} from '../exportUtils';

interface AdminDashboardProps {
  trips: Trip[];
  onUpdateTrip: (trip: Trip) => void;
  onAddTrip: (trip: Trip) => void;
  onDeleteTrip: (tripId: string) => void;
}

const REJECTION_REASONS = [
    "Foto borrosa / No visible",
    "Ángulo incorrecto",
    "Documento incompleto",
    "Unidad no visible",
    "Poca iluminación",
    "Ubicación no coincide"
];

const SafeImage: React.FC<{ src: string; alt: string; className: string; onClick?: () => void }> = ({ src, alt, className, onClick }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  return (
    <div className={`relative overflow-hidden flex items-center justify-center ${className} bg-slate-100 cursor-pointer transition-transform hover:scale-[1.02]`} onClick={onClick}>
      {loading && <Loader className="absolute h-5 w-5 animate-spin text-slate-400 z-10" />}
      
      {error ? (
        <div className="flex flex-col items-center justify-center p-2 text-center w-full h-full">
          <FileWarning className="h-5 w-5 text-red-500 mb-1" />
          <button 
            onClick={(e) => { e.stopPropagation(); setError(false); setLoading(true); setRetryCount(prev => prev + 1); }}
            className="text-[8px] font-bold text-blue-600 underline"
          >
            Reintentar
          </button>
        </div>
      ) : (
        <img 
          src={`${src}${retryCount > 0 ? `?retry=${retryCount}` : ''}`} 
          alt={alt} 
          className={`w-full h-full object-cover transition-opacity duration-300 ${loading ? 'opacity-0' : 'opacity-100'}`}
          onLoad={() => setLoading(false)}
          onError={() => { setError(true); setLoading(false); }}
        />
      )}
    </div>
  );
};

const generateUUID = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    var r = Math.random() * 16 | 0, v = c == 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
};

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ trips, onUpdateTrip, onAddTrip, onDeleteTrip }) => {
  const [activeTab, setActiveTab] = useState<'MONITOR' | 'CREATE' | 'HISTORY' | 'FLEET' | 'OPERATORS' | 'CLIENTS' | 'EXPENSES' | 'DATABASE'>('MONITOR');
  const [filterText, setFilterText] = useState('');
  
  // Filtros por fecha / período para consultas y descargas
  const [dateFilterMode, setDateFilterMode] = useState<DateFilterMode>('ALL');
  const [customDateStart, setCustomDateStart] = useState<string>('');
  const [customDateEnd, setCustomDateEnd] = useState<string>('');

  // Filtro por estatus de viaje
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [audioEnabled, setAudioEnabled] = useState(false);
  const [showDbPassword, setShowDbPassword] = useState(false);
  const [copiedDbText, setCopiedDbText] = useState<string | null>(null);

  const handleCopyDb = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedDbText(label);
    setTimeout(() => setCopiedDbText(null), 2000);
  };
  const [selectedTripForMonitor, setSelectedTripForMonitor] = useState<Trip | null>(null);
  const [showRejectionMenu, setShowRejectionMenu] = useState(false);
  const [selectedImage, setSelectedImage] = useState<string | null>(null); 
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  
  const [uploadingPdfId, setUploadingPdfId] = useState<string | null>(null);
  const autoAlertsSent = useRef<Set<string>>(new Set());

  // Estado para Módulo de Gastos y Edición de Gastos por Operador
  const [expenseSearch, setExpenseSearch] = useState('');
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState<'ALL' | 'OPERATIVO' | 'GASTOS' | 'MANTENIMIENTO'>('ALL');
  // Filtros avanzados para Vista Previa y Exportación de Base de Datos Maestra
  const [dbPeriodMode, setDbPeriodMode] = useState<'ALL' | 'DAY' | 'WEEK' | 'MONTH' | 'CUSTOM'>('ALL');
  const [dbDayDate, setDbDayDate] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });
  const [dbWeekAnchorDate, setDbWeekAnchorDate] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });
  const [dbMonthNum, setDbMonthNum] = useState<number>(() => new Date().getMonth() + 1);
  const [dbMonthYear, setDbMonthYear] = useState<number>(() => new Date().getFullYear());
  const [dbCustomStart, setDbCustomStart] = useState<string>('');
  const [dbCustomEnd, setDbCustomEnd] = useState<string>('');
  const [dbOperatorFilter, setDbOperatorFilter] = useState<string>('ALL');
  const [dbUnitFilter, setDbUnitFilter] = useState<string>('ALL');
  const [dbClientFilter, setDbClientFilter] = useState<string>('ALL');
  const [dbProjectFilter, setDbProjectFilter] = useState<string>('ALL');
  const [dbSearch, setDbSearch] = useState<string>('');
  const [editingExpense, setEditingExpense] = useState<{
    tripId: string;
    tripCode: string;
    recordId: string;
    category: 'OPERATIVO' | 'GASTOS' | 'MANTENIMIENTO';
    items: {
      concept: string;
      amount: number | string;
      liters?: number;
      pricePerLiter?: number;
      odometer?: number;
    }[];
  } | null>(null);
  const [isSavingExpenseEdit, setIsSavingExpenseEdit] = useState(false);

  // Estado para registro de viaje
  const [editingTripId, setEditingTripId] = useState<string | null>(null);
  const [lastCreatedTrip, setLastCreatedTrip] = useState<Trip | null>(null);
  const [newTrip, setNewTrip] = useState({
    code: '', 
    client: '',
    project: '',
    origin: '',
    originAddress: '',
    originMapsLink: '',
    scheduledDate: new Date().toISOString().split('T')[0],
    appointment: '',
    fechaInicioRuta: '',
    odometerStart: '',
    odometerAnterior: '',
    instructions: '',
    indicaciones_pdf_url: '',
    plate: '', 
    operator_id: '',
    gastosDepositados: '',
    combustibleAsignado: '',
    precioPorLitro: '',
    kmEstimados: '',
    folioCliente: '',
    clienteDescarga: '',
    linea: 'TBS',
    casetasIave: '',
    gastoAlimentos: '',
    gastoCasetasEfectivo: '',
    gastoManiobras: '',
    gastoOtros: '',
    rendimientoEsperado: '',
    observaciones: '',
    destinations: [
      { id: Date.now().toString(), name: '', mapsLink: '', destinationAddress: '', date: '', appointment: '', currentStageIndex: 0, status: 'PENDING' as const, instructions: '', instructions_pdf_url: '', tripNumber: '' }
    ]
  });

  // Estado para Flota (Unidades)
  const [unitData, setUnitData] = useState({ 
    eco: '', 
    plate: '', 
    type: 'Camioneta', 
    box_type: 'Caja Seca',
    current_odometer: '',
    expected_yield: '' 
  });
  const [unitsList, setUnitsList] = useState<Unit[]>([]);
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);

  // Estado para Operadores
  const [operatorData, setOperatorData] = useState({ 
      name: '', 
      username: '', 
      password: '', 
      license_number: '', 
      unit_number: '', 
      plate: '',
      role: 'OPERATOR'
  });
  const [operatorsList, setOperatorsList] = useState<Operator[]>([]);
  const [editingOperatorId, setEditingOperatorId] = useState<string | null>(null);
  
  // Estado para Catálogo de Clientes y Direcciones
  const [clientsList, setClientsList] = useState<ClientRoute[]>([]);
  const [clientsTableMissing, setClientsTableMissing] = useState(false);

  // Estado para mostrar contraseña en formulario de operador
  const [showOperatorPass, setShowOperatorPass] = useState(false);

  const criticalTrips = trips.filter(t => t.hasIncident || t.status === TripStatus.DELAYED || t.status === TripStatus.INCIDENT);

  const CLIENTES_LOCAL_KEY = 'tbs_clientes_catalog_v1';

  const makeClientRouteKey = (r: Pick<ClientRoute, 'cliente' | 'proyecto' | 'lugar_carga' | 'direccion_carga' | 'lugar_descarga' | 'direccion_descarga'>) =>
    [
      (r.cliente || '').trim().toLowerCase(),
      (r.proyecto || '').trim().toLowerCase(),
      (r.lugar_carga || '').trim().toLowerCase(),
      (r.direccion_carga || '').trim().toLowerCase(),
      (r.lugar_descarga || '').trim().toLowerCase(),
      (r.direccion_descarga || '').trim().toLowerCase()
    ].join('|');

  const loadLocalClients = (): ClientRoute[] => {
    try {
      const raw = localStorage.getItem(CLIENTES_LOCAL_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    const seeded: ClientRoute[] = SAMPLE_CLIENT_ROUTES.map(r => ({
      ...r,
      id: generateUUID()
    }));
    try {
      localStorage.setItem(CLIENTES_LOCAL_KEY, JSON.stringify(seeded));
    } catch {
      // ignore
    }
    return seeded;
  };

  const saveLocalClients = (rows: ClientRoute[]) => {
    try {
      localStorage.setItem(CLIENTES_LOCAL_KEY, JSON.stringify(rows));
    } catch {
      // ignore
    }
  };

  const fetchClientsCatalog = async () => {
    try {
      const { data, error } = await supabase
        .from('clientes')
        .select('*')
        .order('cliente', { ascending: true });

      if (error) {
        const msg = (error.message || '').toLowerCase();
        if (
          error.code === '42P01' ||
          error.code === 'PGRST205' ||
          msg.includes('does not exist') ||
          msg.includes('could not find the table') ||
          msg.includes('clientes')
        ) {
          setClientsTableMissing(true);
          setClientsList(loadLocalClients());
          return;
        }
        console.warn('Error al consultar catálogo de clientes:', error.message);
        return;
      }

      setClientsTableMissing(false);
      if (data && data.length > 0) {
        setClientsList(data as ClientRoute[]);
      } else {
        // Si la tabla existe en Supabase pero está vacía la primera vez, precargar los 6 registros de prueba solicitados
        const alreadySeeded = localStorage.getItem('tbs_clientes_supabase_seeded_v1') === '1';
        if (!alreadySeeded) {
          const { data: inserted, error: seedErr } = await supabase
            .from('clientes')
            .insert(SAMPLE_CLIENT_ROUTES)
            .select('*');
          if (!seedErr && inserted) {
            localStorage.setItem('tbs_clientes_supabase_seeded_v1', '1');
            setClientsList(inserted as ClientRoute[]);
            return;
          }
        }
        setClientsList([]);
      }
    } catch (err) {
      console.warn('Excepción al cargar clientes:', err);
      setClientsTableMissing(true);
      setClientsList(loadLocalClients());
    }
  };

  const handleSaveClientRoute = async (data: Omit<ClientRoute, 'id'>, editingId: string | null) => {
    if (clientsTableMissing) {
      let next: ClientRoute[];
      if (editingId) {
        next = clientsList.map(c => (c.id === editingId ? { ...c, ...data } : c));
      } else {
        next = [{ ...data, id: generateUUID(), created_at: new Date().toISOString() }, ...clientsList];
      }
      setClientsList(next);
      saveLocalClients(next);
      playSound('success');
      return;
    }

    if (editingId) {
      const { error } = await supabase.from('clientes').update(data).eq('id', editingId);
      if (error) throw error;
    } else {
      const { error } = await supabase.from('clientes').insert(data);
      if (error) throw error;
    }
    await fetchClientsCatalog();
    playSound('success');
  };

  const handleBulkImportClients = async (
    rows: Omit<ClientRoute, 'id'>[]
  ): Promise<{ inserted: number; duplicates: number }> => {
    const existingKeys = new Set(clientsList.map(makeClientRouteKey));
    const uniqueToInsert: Omit<ClientRoute, 'id'>[] = [];
    let duplicates = 0;

    for (const row of rows) {
      const key = makeClientRouteKey(row);
      if (existingKeys.has(key)) {
        duplicates++;
      } else {
        existingKeys.add(key);
        uniqueToInsert.push(row);
      }
    }

    if (uniqueToInsert.length === 0) {
      return { inserted: 0, duplicates };
    }

    if (clientsTableMissing) {
      const added: ClientRoute[] = uniqueToInsert.map(r => ({
        ...r,
        id: generateUUID(),
        created_at: new Date().toISOString()
      }));
      const next = [...clientsList, ...added];
      setClientsList(next);
      saveLocalClients(next);
      playSound('success');
      return { inserted: added.length, duplicates };
    }

    const { error } = await supabase.from('clientes').insert(uniqueToInsert);
    if (error) throw error;
    await fetchClientsCatalog();
    playSound('success');
    return { inserted: uniqueToInsert.length, duplicates };
  };

  const handleDeleteClientRoute = async (id: string) => {
    if (clientsTableMissing) {
      const next = clientsList.filter(c => c.id !== id);
      setClientsList(next);
      saveLocalClients(next);
      return;
    }
    const { error } = await supabase.from('clientes').delete().eq('id', id);
    if (error) {
      alert(`Error al eliminar cliente: ${error.message}`);
      return;
    }
    setClientsList(prev => prev.filter(c => c.id !== id));
  };

  // Fetch initial data
  useEffect(() => {
      const fetchData = async () => {
          // Fetch units for all tabs where we need to display unit eco or manage them
          const { data: unitsData } = await supabase.from('unidades').select('*').order('created_at', { ascending: false });
          if (unitsData) setUnitsList(unitsData as Unit[]);
          
          // Fetch operators for all tabs where we need to display operator names
          const { data: operatorsData } = await supabase.from('operadores').select('*').order('created_at', { ascending: false });
          if (operatorsData) setOperatorsList(operatorsData as Operator[]);

          // Fetch clients catalog for Clientes tab and Nuevo/Editar Viaje sync
          await fetchClientsCatalog();
      };
      fetchData();
  }, [activeTab]);

  const resolveTripOperatorName = (trip: Trip): string => {
    if (trip.operator_id && String(trip.operator_id).trim() !== '') {
      const opIdClean = String(trip.operator_id).trim().toLowerCase();
      const byId = operatorsList.find(op =>
        (op.id && String(op.id).trim().toLowerCase() === opIdClean) ||
        (op.username && op.username.trim().toLowerCase() === opIdClean) ||
        (op.name && op.name.trim().toLowerCase() === opIdClean)
      );
      if (byId) return byId.name;
    }
    if (trip.plate) {
      const cleanPlate = trip.plate.trim().toLowerCase();
      const byPlate = operatorsList.find(op => op.plate && op.plate.trim().toLowerCase() === cleanPlate);
      if (byPlate) return byPlate.name;
    }
    return 'Sin Asignar';
  };

  // --- SINCRONIZACIÓN EN TIEMPO REAL DEL MONITOR ---
  useEffect(() => {
    if (selectedTripForMonitor) {
      const updatedTrip = trips.find(t => t.id === selectedTripForMonitor.id);
      if (updatedTrip) {
        setSelectedTripForMonitor(updatedTrip);
      } else {
         setSelectedTripForMonitor(null);
      }
    }
  }, [trips]); 
  // -----------------------------------------------

  // ... (Se mantiene el resto del código de Unidades y Operadores igual) ...
  // [Se omite el código repetitivo de handleRegisterUnit, handleEditUnit, etc. para ir directo a la solución en handleCreateTrip]
  
  const handleRegisterUnit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (isSubmitting) return;

      setIsSubmitting(true);
      try {
          const payload = {
            eco: unitData.eco,
            plate: unitData.plate,
            type: unitData.type,
            box_type: unitData.box_type,
            current_odometer: unitData.current_odometer ? parseFloat(unitData.current_odometer) : 0,
            expected_yield: unitData.expected_yield ? parseFloat(unitData.expected_yield) : null,
            status: 'AVAILABLE'
          };

          if (editingUnitId) {
              const { error } = await supabase.from('unidades')
                  .update({
                      eco: unitData.eco,
                      plate: unitData.plate,
                      type: unitData.type,
                      box_type: unitData.box_type,
                      current_odometer: payload.current_odometer,
                      expected_yield: payload.expected_yield
                  })
                  .eq('id', editingUnitId);

              if (error) throw error;
              alert("✅ Unidad actualizada correctamente");
              setEditingUnitId(null);
          } else {
              const { error } = await supabase.from('unidades').insert([payload]);

              if (error) throw error;
              alert("✅ Unidad registrada correctamente");
          }
          
          setUnitData({ eco: '', plate: '', type: 'Camioneta', box_type: 'Caja Seca', current_odometer: '', expected_yield: '' });
          playSound('success');
          const { data } = await supabase.from('unidades').select('*').order('created_at', { ascending: false });
          if (data) setUnitsList(data as Unit[]);

      } catch (err: any) {
          console.error("Error gestión unidad", err);
          playSound('alert');
          alert(`Error al procesar unidad: ${err.message || JSON.stringify(err)}`);
      } finally {
          setIsSubmitting(false);
      }
  };

  const handleEditUnit = (unit: Unit) => {
      setUnitData({ 
        eco: unit.eco, 
        plate: unit.plate, 
        type: unit.type, 
        box_type: unit.box_type,
        current_odometer: unit.current_odometer ? unit.current_odometer.toString() : '',
        expected_yield: unit.expected_yield ? unit.expected_yield.toString() : ''
      });
      setEditingUnitId(unit.id);
      window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelEditUnit = () => {
      setUnitData({ eco: '', plate: '', type: 'Camioneta', box_type: 'Caja Seca', current_odometer: '', expected_yield: '' });
      setEditingUnitId(null);
  };

  const handleDeleteUnit = async (id: string) => {
      if (!confirm("⚠️ ¿Estás seguro de ELIMINAR permanentemente esta unidad de la base de datos?\nSe borrará directamente de Supabase para que el sistema no la vuelva a cargar.")) return;
      try {
          const { error } = await supabase.from('unidades').delete().eq('id', id);
          if (error) throw error;
          setUnitsList(prev => prev.filter(u => u.id !== id));
          playSound('notification');
      } catch (err: any) {
          console.error("Error eliminando unidad en Supabase", err);
          alert(`Error al eliminar unidad de Supabase: ${err.message || 'Error desconocido'}`);
      }
  };

  const handleRegisterOperator = async (e: React.FormEvent) => {
      e.preventDefault();
      if (isSubmitting) return;
      setIsSubmitting(true);

      try {
          const payload = {
              name: operatorData.name,
              username: operatorData.username,
              password: operatorData.password,
              license_number: operatorData.license_number || 'N/A',
              unit_number: operatorData.unit_number || 'N/A',
              plate: operatorData.plate || 'N/A',
              status: 'AVAILABLE',
              role: operatorData.role
          };

          if (editingOperatorId) {
              const previousOp = operatorsList.find(op => op.id === editingOperatorId);
              if (previousOp?.plate && previousOp.plate !== 'N/A' && previousOp.plate !== payload.plate) {
                  // Respalda viajes históricos sin operator_id que pertenecían a la placa anterior de este operador
                  await supabase
                      .from('viajes')
                      .update({ operator_id: editingOperatorId })
                      .eq('plate', previousOp.plate)
                      .is('operator_id', null);
              }

              const { error } = await supabase.from('operadores')
                  .update(payload)
                  .eq('id', editingOperatorId);
              if (error) throw error;
              alert("✅ Operador actualizado correctamente");
              setEditingOperatorId(null);
          } else {
              const { data: existing } = await supabase.from('operadores').select('id').eq('username', operatorData.username).single();
              if (existing) {
                  alert("⚠️ El nombre de usuario ya existe. Elige otro.");
                  setIsSubmitting(false);
                  return;
              }

              const { error } = await supabase.from('operadores').insert([payload]);
              if (error) throw error;
              alert("✅ Operador registrado exitosamente");
          }

          setOperatorData({ name: '', username: '', password: '', license_number: '', unit_number: '', plate: '', role: 'OPERATOR' });
          playSound('success');
          
          const { data } = await supabase.from('operadores').select('*').order('created_at', { ascending: false });
          if (data) setOperatorsList(data as Operator[]);

      } catch (err: any) {
          console.error("Error operador", err);
          playSound('alert');
          alert(`Error: ${err.message || 'Verifique los datos'}`);
      } finally {
          setIsSubmitting(false);
      }
  };

  const handleEditOperator = (op: Operator) => {
      setOperatorData({
          name: op.name,
          username: op.username || '',
          password: op.password || '',
          license_number: op.license_number || '',
          unit_number: op.unit_number || '',
          plate: op.plate || '',
          role: op.role || 'OPERATOR'
      });
      setEditingOperatorId(op.id);
      window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelEditOperator = () => {
      setOperatorData({ name: '', username: '', password: '', license_number: '', unit_number: '', plate: '', role: 'OPERATOR' });
      setEditingOperatorId(null);
  };

  const handleDeleteOperator = async (id: string) => {
      if (!confirm("⚠️ ¿Estás seguro de ELIMINAR a este operador de la base de datos?\nSe borrará su cuenta y acceso directamente de Supabase para que no se vuelva a cargar.")) return;
      try {
          const { error } = await supabase.from('operadores').delete().eq('id', id);
          if (error) throw error;
          setOperatorsList(prev => prev.filter(op => op.id !== id));
          playSound('notification');
      } catch (err: any) {
          console.error("Error eliminando operador en Supabase", err);
          alert(`Error al eliminar operador de Supabase: ${err.message || 'Error desconocido'}`);
      }
  };

  useEffect(() => {
    if (criticalTrips.length > 0 && audioEnabled) {
      const audio = new Audio('https://codeskulptor-demos.commondatastorage.googleapis.com/GalaxyInvaders/pause.wav');
      const interval = setInterval(() => {
        audio.play().catch(() => {});
      }, 3000);
      return () => clearInterval(interval);
    }
  }, [criticalTrips.length, audioEnabled]);

  // ... (Funciones auxiliares: uploadFileToStorage, handlePdfUpload, etc.) ...
  const uploadFileToStorage = async (file: File): Promise<string | null> => {
    try {
      const fileName = `documentos/${Date.now()}_${file.name}`;
      const { data, error } = await supabase.storage
        .from('evidencias')
        .upload(fileName, file);

      if (error) throw error;
      const { data: urlData } = supabase.storage.from('evidencias').getPublicUrl(fileName);
      return urlData.publicUrl;
    } catch (err: any) {
      console.error("Error al subir archivo:", err);
      alert("Error al subir el documento. Verifique su conexión.");
      return null;
    }
  };

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>, destId: string | 'GENERAL') => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingPdfId(destId);
    const publicUrl = await uploadFileToStorage(file);
    
    if (publicUrl) {
        if (destId === 'GENERAL') {
            setNewTrip(prev => ({ ...prev, indicaciones_pdf_url: publicUrl }));
        } else {
            setNewTrip(prev => ({
                ...prev,
                destinations: prev.destinations.map(d => d.id === destId ? { ...d, instructions_pdf_url: publicUrl } : d)
            }));
        }
    }
    setUploadingPdfId(null);
  };

  const handleAddDestination = () => {
    setNewTrip(prev => ({
      ...prev,
      destinations: [
        ...prev.destinations,
        { 
            id: (Date.now() + Math.random()).toString(), 
            name: '', 
            mapsLink: '', 
            destinationAddress: '',
            currentStageIndex: 0, 
            status: 'PENDING' as const,
            date: new Date().toISOString().split('T')[0],
            appointment: '',
            instructions: '',
            instructions_pdf_url: ''
        }
      ]
    }));
  };

  const handleRemoveDestination = (id: string) => {
    if (newTrip.destinations.length <= 1) return;
    setNewTrip(prev => ({
      ...prev,
      destinations: prev.destinations.filter(d => d.id !== id)
    }));
  };

  const updateDestination = (id: string, field: string, value: string) => {
    setNewTrip(prev => ({
      ...prev,
      destinations: prev.destinations.map(d => d.id === id ? { ...d, [field]: value } : d)
    }));
  };

  const handleBreakdownExpenseChange = (
    field: 'gastoCasetasEfectivo' | 'gastoAlimentos' | 'gastoManiobras' | 'gastoOtros',
    value: string
  ) => {
    setNewTrip(prev => {
      const next = { ...prev, [field]: value };
      const sum =
        (parseFloat(next.gastoCasetasEfectivo || '0') || 0) +
        (parseFloat(next.gastoAlimentos || '0') || 0) +
        (parseFloat(next.gastoManiobras || '0') || 0) +
        (parseFloat(next.gastoOtros || '0') || 0);
      return {
        ...next,
        gastosDepositados: sum > 0 ? String(Number(sum.toFixed(2))) : ''
      };
    });
  };

  const handleApproveEvidence = async (trip: Trip) => {
    const newStatus = TripStatus.REVIEWED;
    const approveTs = Date.now();
    const stageName = TRIP_STAGES[trip.currentStageIndex]?.label || `Etapa ${trip.currentStageIndex}`;

    // Registrar Evento en la Línea de Tiempo y Auditoría
    const approveEvent = createTripEvent(
        'EVIDENCIA',
        `Evidencias revisadas y aprobadas por el administrador (${stageName})`,
        'Torre de Control / Admin',
        `Estatus actualizado a: Revisado | Validación de fotos exitosa`,
        approveTs
    );
    const updatedEventLog = [...(trip.event_log || []), approveEvent];

    const updatedTrip: Trip = { 
        ...trip, 
        evidenceStatus: 'APPROVED' as EvidenceStatus,
        status: newStatus,
        event_log: updatedEventLog,
        rejectionReason: undefined
    };

    const { error } = await supabase
        .from('viajes')
        .update({ 
            evidence_status: 'APPROVED',
            status: newStatus,
            event_log: updatedEventLog
        })
        .eq('id', trip.id);
    
    await supabase.from('notificaciones').insert({
        target_role: 'OPERATOR',
        target_user_id: trip.operator_id || trip.plate,
        title: '✅ EVIDENCIA APROBADA',
        message: 'Tus fotos han sido validadas por la torre de control.',
        type: 'success'
    });

    if (error) {
        console.error("Error al aprobar evidencia en Supabase:", error);
        return;
    }

    onUpdateTrip(updatedTrip);
    setSelectedTripForMonitor(updatedTrip);
    playSound('success');
  };

  const handleRejectEvidence = async (trip: Trip, reason: string) => {
    const rejectTs = Date.now();
    const stageName = TRIP_STAGES[trip.currentStageIndex]?.label || `Etapa ${trip.currentStageIndex}`;

    // Registrar Evento de Rechazo en la Línea de Tiempo
    const rejectEvent = createTripEvent(
        'EVIDENCIA',
        `Evidencias rechazadas por el administrador: ${reason}`,
        'Torre de Control / Admin',
        `Motivo: ${reason} | Etapa: ${stageName}`,
        rejectTs
    );
    const updatedEventLog = [...(trip.event_log || []), rejectEvent];

    const updatedTrip: Trip = { 
        ...trip, 
        evidenceStatus: 'REJECTED' as EvidenceStatus, 
        rejectionReason: reason,
        event_log: updatedEventLog
    };

    const { error } = await supabase
        .from('viajes')
        .update({ 
            evidence_status: 'REJECTED',
            event_log: updatedEventLog
        })
        .eq('id', trip.id);

    await supabase.from('notificaciones').insert({
        target_role: 'OPERATOR',
        target_user_id: trip.operator_id || trip.plate,
        title: '⚠️ EVIDENCIA RECHAZADA',
        message: `Motivo: ${reason}. Por favor captura la evidencia nuevamente.`,
        type: 'alert'
    });

    if (error) return;

    onUpdateTrip(updatedTrip);
    setSelectedTripForMonitor(updatedTrip); 
    setShowRejectionMenu(false);
    playSound('alert');
  };

  const handleDeleteClick = (e: React.MouseEvent, tripId: string) => {
    e.stopPropagation(); 
    const confirmDelete = window.confirm("⚠️ ¿Estás seguro de ELIMINAR permanentemente este viaje de la base de datos?\nSe borrará directamente de Supabase para que el sistema no lo vuelva a cargar.");
    if (confirmDelete) {
      if (selectedTripForMonitor?.id === tripId) {
        setSelectedTripForMonitor(null);
      }
      onDeleteTrip(tripId);
    }
  };

  // --- GESTIÓN DE GASTOS REPORTADOS POR OPERADORES ---
  const handleOpenEditExpense = (tripId: string, record: ExpenseRecord) => {
    const targetTrip = trips.find(t => t.id === tripId);
    setEditingExpense({
      tripId,
      tripCode: targetTrip?.code || 'VIAJE',
      recordId: record.id,
      category: record.category,
      items: (record.items && record.items.length > 0)
        ? record.items.map(it => ({ ...it }))
        : [{ concept: 'Gasto registrado', amount: record.total || 0 }]
    });
  };

  const handleCancelEditExpense = () => {
    setEditingExpense(null);
  };

  const handleAddExpenseItemRow = () => {
    if (!editingExpense) return;
    setEditingExpense({
      ...editingExpense,
      items: [...editingExpense.items, { concept: '', amount: 0 }]
    });
  };

  const handleRemoveExpenseItemRow = (index: number) => {
    if (!editingExpense || editingExpense.items.length <= 1) return;
    setEditingExpense({
      ...editingExpense,
      items: editingExpense.items.filter((_, i) => i !== index)
    });
  };

  const handleExpenseItemChange = (index: number, field: string, value: any) => {
    if (!editingExpense) return;
    const newItems = [...editingExpense.items];
    newItems[index] = { ...newItems[index], [field]: value };
    setEditingExpense({
      ...editingExpense,
      items: newItems
    });
  };

  const handleDeleteExpense = async (tripId: string, recordId: string) => {
    const confirmDelete = window.confirm("⚠️ ¿Estás seguro de ELIMINAR este gasto registrado por el operador?\nEsta acción actualizará los registros en Supabase.");
    if (!confirmDelete) return;

    const targetTrip = trips.find(t => t.id === tripId);
    if (!targetTrip) return;

    const updatedExtraCosts = (targetTrip.extraCosts || []).filter(r => r.id !== recordId);
    const updatedTrip: Trip = { ...targetTrip, extraCosts: updatedExtraCosts };

    try {
      const { error } = await supabase.from('viajes').update({ extra_costs: updatedExtraCosts }).eq('id', tripId);
      if (error) {
        console.error("Error al borrar gasto en Supabase:", error);
        alert("Error al eliminar gasto: " + error.message);
        return;
      }
      onUpdateTrip(updatedTrip);
      if (selectedTripForMonitor?.id === tripId) {
        setSelectedTripForMonitor(updatedTrip);
      }
      playSound('info');
    } catch (err: any) {
      console.error("Error deleting expense:", err);
      alert("Error al eliminar gasto: " + (err.message || 'Error desconocido'));
    }
  };

  const handleSaveEditedExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExpense) return;

    const targetTrip = trips.find(t => t.id === editingExpense.tripId);
    if (!targetTrip) return;

    const validItems = editingExpense.items.map(it => ({
      ...it,
      concept: it.concept.trim(),
      amount: Number(it.amount) || 0
    })).filter(it => it.concept !== '');

    if (validItems.length === 0) {
      alert("Por favor ingresa al menos un concepto de gasto.");
      return;
    }

    const calculatedTotal = validItems.reduce((acc, it) => acc + (Number(it.amount) || 0), 0);

    setIsSavingExpenseEdit(true);
    try {
      const updatedExtraCosts = (targetTrip.extraCosts || []).map(r => {
        if (r.id === editingExpense.recordId) {
          return {
            ...r,
            category: editingExpense.category,
            items: validItems,
            total: calculatedTotal
          };
        }
        return r;
      });

      const updatedTrip: Trip = { ...targetTrip, extraCosts: updatedExtraCosts };
      const { error } = await supabase.from('viajes').update({ extra_costs: updatedExtraCosts }).eq('id', editingExpense.tripId);
      if (error) {
        console.error("Error actualizando gasto en Supabase:", error);
        alert("Error al actualizar gasto: " + error.message);
        setIsSavingExpenseEdit(false);
        return;
      }

      onUpdateTrip(updatedTrip);
      if (selectedTripForMonitor?.id === editingExpense.tripId) {
        setSelectedTripForMonitor(updatedTrip);
      }
      setEditingExpense(null);
      playSound('success');
    } catch (err: any) {
      console.error("Error saving expense edit:", err);
      alert("Error al guardar: " + (err.message || 'Error desconocido'));
    } finally {
      setIsSavingExpenseEdit(false);
    }
  };

  const generateOrderPDF = (trip: Trip) => {
    setIsGeneratingPdf(true);
    try {
        const doc = new jsPDF();
        
        doc.setFillColor(15, 23, 42); 
        doc.rect(0, 0, 210, 24, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFontSize(16);
        doc.setFont("helvetica", "bold");
        doc.text("TBS Logistics Services", 14, 12);
        doc.setFontSize(9);
        doc.text("ORDEN DE SERVICIO / BITÁCORA", 14, 18);
        
        doc.text(`FOLIO: ${trip.code}`, 195, 12, { align: "right" });
        doc.text(`FECHA: ${trip.date}`, 195, 18, { align: "right" });

        let yPos = 32; 
        doc.setTextColor(0, 0, 0);
        doc.setFontSize(10);
        doc.setFont("helvetica", "bold");
        doc.setFillColor(241, 245, 249); 
        doc.rect(14, yPos - 4, 182, 6, 'F');
        doc.text("1. INFORMACIÓN GENERAL", 16, yPos);
        yPos += 8;

        const generalInfo = [
            ["Operador:", resolveTripOperatorName(trip)],
            ["Cliente:", trip.client],
            ["Proyecto:", trip.project],
            ["Origen:", trip.origin],
            ["Dirección Origen:", trip.originAddress || "No especificada"],
            ["Link Maps:", trip.originMapsLink || "No disponible"],
            ["Cita Carga:", `${trip.date} - ${trip.appointment}`]
        ];

        autoTable(doc, {
            startY: yPos,
            body: generalInfo,
            theme: 'plain',
            styles: { fontSize: 8, cellPadding: 1, minCellHeight: 4 },
            columnStyles: { 0: { fontStyle: 'bold', cellWidth: 40 } }
        });

        yPos = (doc as any).lastAutoTable.finalY + 8;
        doc.setFontSize(10);
        doc.setFont("helvetica", "bold");
        doc.setFillColor(241, 245, 249);
        doc.rect(14, yPos - 4, 182, 6, 'F');
        doc.text("2. ITINERARIO Y DESTINOS", 16, yPos);
        yPos += 8;

        // FIX: Explicitly type destinations and ensure the fallback object conforms to TripDestination interface.
        const destinations: TripDestination[] = trip.destinations && trip.destinations.length > 0 
            ? trip.destinations 
            : [{ id: 'main', name: trip.destination, mapsLink: trip.destinationMapsLink, currentStageIndex: 0, status: 'PENDING' as const }];

        destinations.forEach((dest, idx) => {
             if (yPos > 270) {
                 doc.addPage();
                 yPos = 20;
             }

             doc.setFontSize(9);
             doc.setFont("helvetica", "bold");
             doc.setTextColor(30, 58, 138);
             doc.text(`DESTINO #${idx + 1}: ${dest.name}`, 14, yPos);
             yPos += 4;
             
             const destData: (string | { content: string; styles: any })[][] = [
                 ["Dirección:", dest.destinationAddress || "No especificada"],
                 ["Link Maps:", dest.mapsLink || "No disponible"]
             ];

             if (idx === 0) {
                 destData.push(["Cita Destino:", `${dest.date || ''} ${dest.appointment || ''}`.trim() || "No especificada"]);
                 destData.push(["Indicaciones:", trip.instructions || "Sin indicaciones"]);
                 destData.push(["PDF Adjunto:", trip.indicaciones_pdf_url ? "SÍ" : "NO"]);
             } else {
                 destData.push(["Cita Destino:", `${dest.date || ''} ${dest.appointment || ''}`.trim() || "No especificada"]);
                 if (dest.tripNumber) destData.push(["No. Viaje / Ref:", dest.tripNumber]);
                 if (dest.client) destData.push(["Cliente:", dest.client]);
                 if (dest.origin) destData.push(["Origen:", dest.origin]);
                 if (dest.instructions) destData.push(["Indicaciones:", dest.instructions]);
                 if (dest.instructions_pdf_url) destData.push(["PDF:", "SÍ"]);
             }

             autoTable(doc, {
                startY: yPos,
                body: destData,
                theme: 'grid',
                styles: { fontSize: 7, cellPadding: 1 },
                columnStyles: { 0: { fontStyle: 'bold', cellWidth: 35, fillColor: [248, 250, 252] } },
                margin: { left: 14 }
             });

             yPos = (doc as any).lastAutoTable.finalY + 6;
        });

        if (yPos + 30 > 280) { doc.addPage(); yPos = 20; }
        
        doc.setTextColor(0,0,0);
        doc.setFontSize(10);
        doc.setFont("helvetica", "bold");
        doc.setFillColor(241, 245, 249);
        doc.rect(14, yPos - 4, 182, 6, 'F');
        doc.text("3. ASIGNACIÓN DE UNIDAD Y ODÓMETRO", 16, yPos);
        yPos += 8;

        const totalDistance = (trip.odometerStart && trip.odometerEnd) ? (trip.odometerEnd - trip.odometerStart) : null;
        const operatorName = resolveTripOperatorName(trip);
        const unitEco = unitsList.find(u => u.plate === trip.plate)?.eco || trip.plate;

        autoTable(doc, {
            startY: yPos,
            body: [
                ["Unidad:", unitEco],
                ["Estatus:", trip.status],
                ["Operador:", operatorName],
                ["Odómetro Anterior:", trip.odometerAnterior ? `${trip.odometerAnterior} KM` : "NO REGISTRADO"],
                ["Odómetro Inicial:", trip.odometerStart ? `${trip.odometerStart} KM` : "NO REGISTRADO"],
                ["Odómetro Final:", trip.odometerEnd ? `${trip.odometerEnd} KM` : "NO REGISTRADO"],
                ["Recorrido Total:", totalDistance !== null ? `${totalDistance} KM` : "NO CALCULABLE"],
                ["Gastos Depositados:", trip.gastosDepositados ? `$${trip.gastosDepositados}` : "N/A"],
                ["Combustible Asignado:", trip.combustibleAsignado ? `${trip.combustibleAsignado} L` : "N/A"],
                ["Precio por Litro:", trip.precioPorLitro ? `$${trip.precioPorLitro}` : "N/A"],
                ["Costo Total Combustible:", trip.costoTotalCombustible ? `$${trip.costoTotalCombustible}` : "N/A"],
                ["KM Estimados:", trip.kmEstimados ? `${trip.kmEstimados} KM` : "N/A"]
            ],
            theme: 'plain',
            styles: { fontSize: 8, cellPadding: 1 },
            columnStyles: { 0: { fontStyle: 'bold', cellWidth: 40 } }
        });

        if (trip.extraCosts && trip.extraCosts.length > 0) {
            yPos = (doc as any).lastAutoTable.finalY + 8;
            if (yPos + 30 > 280) { doc.addPage(); yPos = 20; }

            doc.setFillColor(241, 245, 249);
            doc.rect(14, yPos - 4, 182, 6, 'F');
            doc.text("4. REGISTRO DE GASTOS, OPERATIVO Y MANTENIMIENTO", 16, yPos);
            yPos += 8;

            const expenseData: any[] = [];
            let grandTotal = 0;

            trip.extraCosts.forEach(record => {
                const hasEvidence = record.evidence && record.evidence.length > 0;
                
                record.items.forEach(item => {
                    let desc = item.concept;
                    
                    if (desc.includes('Reporte urgente')) {
                        desc = `!!! URGENTE !!! ${desc}`;
                    }

                    if (item.liters && item.pricePerLiter) {
                        desc += ` (${item.liters}L a $${item.pricePerLiter}/L - Odo: ${item.odometer})`;
                    }

                    if (hasEvidence) {
                        desc += ' [EVIDENCIA ADJUNTA]';
                    }

                    // PROTECCIÓN CONTRA STRINGS EN AMOUNT
                    const safeAmount = Number(item.amount || 0);

                    expenseData.push([
                        record.category,
                        desc,
                        `$${safeAmount.toFixed(2)}`
                    ]);
                    
                    grandTotal += safeAmount;
                });
            });

            expenseData.push([
                { content: 'TOTAL ACUMULADO', colSpan: 2, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: `$${Number(grandTotal).toFixed(2)}`, styles: { fontStyle: 'bold', fillColor: [240, 240, 240] } }
            ]);

            autoTable(doc, {
                startY: yPos,
                head: [['Categoría', 'Concepto / Detalle', 'Monto']],
                body: expenseData,
                theme: 'striped',
                styles: { fontSize: 7, cellPadding: 2, valign: 'middle' }, 
                columnStyles: { 
                    0: { fontStyle: 'bold', cellWidth: 25 },
                    2: { halign: 'right', fontStyle: 'bold' } 
                }
            });
        }

        // 5. LÍNEA DE TIEMPO Y AUDITORÍA DE EVENTOS (FECHA Y HORA EXACTA)
        const allEvents = buildFullTripEventLog(trip, operatorName);
        if (allEvents && allEvents.length > 0) {
            yPos = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 8 : yPos + 8;
            if (yPos + 35 > 280) { doc.addPage(); yPos = 20; }

            doc.setFillColor(241, 245, 249);
            doc.rect(14, yPos - 4, 182, 6, 'F');
            doc.setFontSize(10);
            doc.setFont("helvetica", "bold");
            doc.text("5. AUDITORÍA Y LÍNEA DE TIEMPO DE EVENTOS (FECHA Y HORA EXACTA)", 16, yPos);
            yPos += 8;

            const eventRows = allEvents.map(evt => [
                evt.dateFormatted || formatFullDateTime(evt.timestamp),
                evt.description,
                evt.user || 'Sistema',
                evt.details || '-'
            ]);

            autoTable(doc, {
                startY: yPos,
                head: [['Fecha y Hora', 'Evento / Hito', 'Responsable', 'Detalle']],
                body: eventRows,
                theme: 'striped',
                styles: { fontSize: 7, cellPadding: 2, valign: 'middle' },
                headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
                columnStyles: {
                    0: { fontStyle: 'bold', cellWidth: 32 },
                    1: { cellWidth: 60 },
                    2: { cellWidth: 35 },
                    3: { cellWidth: 55 }
                }
            });
        }

        doc.save(`Orden_Servicio_${trip.code}.pdf`);
        playSound('success');

    } catch (error) {
        console.error("Error generating Order PDF", error);
        alert("Error generando el PDF.");
    } finally {
        setIsGeneratingPdf(false);
    }
  };

  const handleEditTrip = (trip: Trip) => {
    const resolvedOperatorId =
      (trip.operator_id && String(trip.operator_id).trim() !== '' ? trip.operator_id : '') ||
      operatorsList.find(op => op.plate && trip.plate && op.plate.trim().toLowerCase() === trip.plate.trim().toLowerCase())?.id ||
      '';

    setNewTrip({
      code: trip.code,
      client: trip.client,
      project: trip.project,
      origin: trip.origin,
      originAddress: trip.originAddress || '',
      originMapsLink: trip.originMapsLink || '',
      scheduledDate: trip.date || new Date().toISOString().split('T')[0],
      appointment: trip.appointment,
      fechaInicioRuta: trip.fechaInicioRuta || '',
      odometerStart: trip.odometerStart ? trip.odometerStart.toString() : '',
      odometerAnterior: trip.odometerAnterior ? trip.odometerAnterior.toString() : '',
      instructions: trip.instructions || '',
      indicaciones_pdf_url: trip.indicaciones_pdf_url || '',
      plate: trip.plate,
      operator_id: resolvedOperatorId,
      gastosDepositados: trip.gastosDepositados ? trip.gastosDepositados.toString() : '',
      combustibleAsignado: trip.combustibleAsignado ? trip.combustibleAsignado.toString() : '',
      precioPorLitro: trip.precioPorLitro ? trip.precioPorLitro.toString() : '',
      kmEstimados: trip.kmEstimados ? trip.kmEstimados.toString() : '',
      folioCliente: trip.folioCliente || '',
      clienteDescarga: trip.clienteDescarga || '',
      linea: trip.linea || 'TBS',
      casetasIave: trip.casetasIave ? trip.casetasIave.toString() : '',
      gastoAlimentos: trip.gastoAlimentos ? trip.gastoAlimentos.toString() : '',
      gastoCasetasEfectivo: trip.gastoCasetasEfectivo ? trip.gastoCasetasEfectivo.toString() : '',
      gastoManiobras: trip.gastoManiobras ? trip.gastoManiobras.toString() : '',
      gastoOtros: trip.gastoOtros ? trip.gastoOtros.toString() : '',
      rendimientoEsperado: trip.rendimientoEsperado ? trip.rendimientoEsperado.toString() : '',
      observaciones: trip.observaciones || '',
      destinations: trip.destinations && trip.destinations.length > 0 ? trip.destinations : [{ id: Date.now().toString(), name: trip.destination, mapsLink: '', destinationAddress: '', date: '', appointment: '', currentStageIndex: 0, status: 'PENDING' as const, instructions: '', instructions_pdf_url: '', tripNumber: '' }]
    });
    setEditingTripId(trip.id);
    setActiveTab('CREATE');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelEditTrip = () => {
    setNewTrip({ 
      code: '',
      client: '', 
      project: '', 
      origin: '',
      originAddress: '',
      originMapsLink: '', 
      scheduledDate: new Date().toISOString().split('T')[0],
      appointment: '', 
      fechaInicioRuta: '',
      odometerStart: '',
      odometerAnterior: '',
      instructions: '', 
      indicaciones_pdf_url: '', 
      plate: '',
      operator_id: '',
      gastosDepositados: '',
      combustibleAsignado: '',
      precioPorLitro: '',
      kmEstimados: '',
      folioCliente: '',
      clienteDescarga: '',
      linea: 'TBS',
      casetasIave: '',
      gastoAlimentos: '',
      gastoCasetasEfectivo: '',
      gastoManiobras: '',
      gastoOtros: '',
      rendimientoEsperado: '',
      observaciones: '',
      destinations: [{ id: Date.now().toString(), name: '', mapsLink: '', destinationAddress: '', currentStageIndex: 0, status: 'PENDING' as const, instructions: '', instructions_pdf_url: '', tripNumber: '' }]
    });
    setEditingTripId(null);
    setActiveTab('MONITOR');
  };

  const handleUnitSelection = async (selectedPlate: string) => {
      const selectedUnit = unitsList.find(u => u.plate === selectedPlate);
      let lastOdometer = selectedUnit?.current_odometer ? selectedUnit.current_odometer.toString() : '';
      
      try {
          const { data: lastTrip } = await supabase
              .from('viajes')
              .select('odometer_end, odometer_start')
              .eq('plate', selectedPlate)
              .order('created_at', { ascending: false })
              .limit(1)
              .single();
              
          if (lastTrip) {
              if (lastTrip.odometer_end && lastTrip.odometer_end > 0) {
                  lastOdometer = lastTrip.odometer_end.toString();
              } else if (lastTrip.odometer_start && lastTrip.odometer_start > 0) {
                  lastOdometer = lastTrip.odometer_start.toString();
              }
          }
      } catch (err) {
          console.warn('Could not fetch last trip odometer:', err);
      }

      setNewTrip(prev => ({
          ...prev, 
          plate: selectedPlate,
          odometerStart: lastOdometer,
          odometerAnterior: lastOdometer,
          rendimientoEsperado: prev.rendimientoEsperado || (selectedUnit?.expected_yield ? selectedUnit.expected_yield.toString() : '')
      }));
  };

  const handleCreateTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation(); 
    
    if (isSubmitting || isSubmittingRef.current) return; 
    isSubmittingRef.current = true;
    setIsSubmitting(true);

    try {
        let startOdometer = 0;
        const manualOdometer = newTrip.odometerStart ? parseFloat(newTrip.odometerStart) : 0;

        if (manualOdometer > 0) {
            startOdometer = manualOdometer;
        } else {
            const { data: unitData } = await supabase
                .from('unidades')
                .select('current_odometer')
                .eq('plate', newTrip.plate)
                .single();
            
            if (unitData && unitData.current_odometer) {
                startOdometer = unitData.current_odometer;
            }
        }

        const finalCode = newTrip.code.trim() !== '' ? newTrip.code : `VIA-TLS-${Math.floor(Math.random() * 1000)}`;

        if (editingTripId) {
            const updatePayload: Record<string, any> = {
                 code: finalCode,
                 origin: newTrip.origin,
                 origin_address: newTrip.originAddress || '',
                 origin_maps_link: newTrip.originMapsLink || '',
                 destination: newTrip.destinations[0]?.name || 'Varias Paradas',
                 client: newTrip.client,
                 project: newTrip.project,
                 appointment: newTrip.appointment,
                 plate: newTrip.plate,
                 operator_id: newTrip.operator_id,
                 destinos_lista: newTrip.destinations,
                 instructions: newTrip.instructions,
                 indicaciones_pdf_url: newTrip.indicaciones_pdf_url || null,
                 scheduled_date: newTrip.scheduledDate,
                 fecha_inicio_ruta: newTrip.fechaInicioRuta || null,
                 odometer_start: startOdometer || null,
                 
                 gastos_depositados: newTrip.gastosDepositados ? parseFloat(newTrip.gastosDepositados) : null,
                 combustible_asignado: newTrip.combustibleAsignado ? parseFloat(newTrip.combustibleAsignado) : null,
                 precio_por_litro: newTrip.precioPorLitro ? parseFloat(newTrip.precioPorLitro) : null,
                 costo_total_combustible: (newTrip.combustibleAsignado && newTrip.precioPorLitro) ? (parseFloat(newTrip.combustibleAsignado) * parseFloat(newTrip.precioPorLitro)) : null,
                 km_estimados: newTrip.kmEstimados ? parseFloat(newTrip.kmEstimados) : null,
                 folio_cliente: newTrip.folioCliente || null,
                 cliente_descarga: newTrip.clienteDescarga || null,
                 linea: newTrip.linea || 'TBS',
                 casetas_iave: newTrip.casetasIave ? parseFloat(newTrip.casetasIave) : 0,
                 gasto_alimentos: newTrip.gastoAlimentos ? parseFloat(newTrip.gastoAlimentos) : 0,
                 gasto_casetas_efectivo: newTrip.gastoCasetasEfectivo ? parseFloat(newTrip.gastoCasetasEfectivo) : 0,
                 gasto_maniobras: newTrip.gastoManiobras ? parseFloat(newTrip.gastoManiobras) : 0,
                 gasto_otros: newTrip.gastoOtros ? parseFloat(newTrip.gastoOtros) : 0,
                 rendimiento_esperado: newTrip.rendimientoEsperado ? parseFloat(newTrip.rendimientoEsperado) : null,
                 observaciones: newTrip.observaciones || null
            };

            let { error } = await supabase.from('viajes').update(updatePayload).eq('id', editingTripId);

            // Respaldo seguro si aún no se han creado en Supabase las columnas opcionales nuevas
            const optionalTripCols = ['fecha_inicio_ruta', 'gasto_alimentos', 'gasto_casetas_efectivo', 'gasto_maniobras', 'gasto_otros'];
            if (error && error.message && optionalTripCols.some(col => error!.message.toLowerCase().includes(col))) {
                const fallbackPayload = { ...updatePayload };
                optionalTripCols.forEach(col => { delete fallbackPayload[col]; });
                const retry = await supabase.from('viajes').update(fallbackPayload).eq('id', editingTripId);
                error = retry.error;
            }

            if (error) {
                console.error("Error updating trip in Supabase:", error);
                throw error;
            }

            const existingTrip = trips.find(t => t.id === editingTripId);
            if (existingTrip) {
                const updatedTripObj: Trip = {
                    ...existingTrip,
                    code: finalCode,
                    origin: newTrip.origin,
                    originAddress: newTrip.originAddress || '',
                    originMapsLink: newTrip.originMapsLink || '',
                    destination: newTrip.destinations[0]?.name || 'Varias Paradas',
                    client: newTrip.client,
                    project: newTrip.project,
                    appointment: newTrip.appointment,
                    fechaInicioRuta: newTrip.fechaInicioRuta || '',
                    plate: newTrip.plate,
                    operator_id: newTrip.operator_id,
                    destinations: newTrip.destinations,
                    instructions: newTrip.instructions,
                    indicaciones_pdf_url: newTrip.indicaciones_pdf_url || '',
                    date: newTrip.scheduledDate,
                    odometerStart: startOdometer || undefined,
                    gastosDepositados: newTrip.gastosDepositados ? parseFloat(newTrip.gastosDepositados) : undefined,
                    combustibleAsignado: newTrip.combustibleAsignado ? parseFloat(newTrip.combustibleAsignado) : undefined,
                    precioPorLitro: newTrip.precioPorLitro ? parseFloat(newTrip.precioPorLitro) : undefined,
                    costoTotalCombustible: (newTrip.combustibleAsignado && newTrip.precioPorLitro) ? (parseFloat(newTrip.combustibleAsignado) * parseFloat(newTrip.precioPorLitro)) : undefined,
                    kmEstimados: newTrip.kmEstimados ? parseFloat(newTrip.kmEstimados) : undefined,
                    folioCliente: newTrip.folioCliente || '',
                    clienteDescarga: newTrip.clienteDescarga || '',
                    linea: newTrip.linea || 'TBS',
                    casetasIave: newTrip.casetasIave ? parseFloat(newTrip.casetasIave) : 0,
                    gastoAlimentos: newTrip.gastoAlimentos ? parseFloat(newTrip.gastoAlimentos) : 0,
                    gastoCasetasEfectivo: newTrip.gastoCasetasEfectivo ? parseFloat(newTrip.gastoCasetasEfectivo) : 0,
                    gastoManiobras: newTrip.gastoManiobras ? parseFloat(newTrip.gastoManiobras) : 0,
                    gastoOtros: newTrip.gastoOtros ? parseFloat(newTrip.gastoOtros) : 0,
                    rendimientoEsperado: newTrip.rendimientoEsperado ? parseFloat(newTrip.rendimientoEsperado) : undefined,
                    observaciones: newTrip.observaciones || ''
                };
                onUpdateTrip(updatedTripObj);
                setLastCreatedTrip(updatedTripObj);
            }
            
            alert(`✅ Viaje actualizado correctamente. Ya puedes descargar su PDF de Asignación de Viaje.`);
        } else {
            const tripId = generateUUID();
            
            const creationEvent = createTripEvent(
                'ASIGNACION',
                `Viaje asignado a unidad ${newTrip.plate || 'S/N'} (${newTrip.destinations[0]?.name || 'Destino'})`,
                'Torre de Control / Admin',
                `Cliente: ${newTrip.client} | Origen: ${newTrip.origin}`
            );

            const insertPayload: Record<string, any> = {
                 id: tripId,
                 code: finalCode,
                 origin: newTrip.origin,
                 origin_address: newTrip.originAddress || '',
                 origin_maps_link: newTrip.originMapsLink || '',
                 destination: newTrip.destinations[0]?.name || 'Varias Paradas',
                 client: newTrip.client,
                 project: newTrip.project,
                 appointment: newTrip.appointment,
                 status: TripStatus.PENDING_ACCEPTANCE,
                 plate: newTrip.plate,
                 operator_id: newTrip.operator_id,
                 current_stage: 0,
                 destinos_lista: newTrip.destinations,
                 instructions: newTrip.instructions,
                 indicaciones_pdf_url: newTrip.indicaciones_pdf_url || null,
                 scheduled_date: newTrip.scheduledDate,
                 fecha_inicio_ruta: newTrip.fechaInicioRuta || null,
                 odometer_start: startOdometer || null,
                 event_log: [creationEvent],
                 
                 gastos_depositados: newTrip.gastosDepositados ? parseFloat(newTrip.gastosDepositados) : null,
                 combustible_asignado: newTrip.combustibleAsignado ? parseFloat(newTrip.combustibleAsignado) : null,
                 precio_por_litro: newTrip.precioPorLitro ? parseFloat(newTrip.precioPorLitro) : null,
                 costo_total_combustible: (newTrip.combustibleAsignado && newTrip.precioPorLitro) ? (parseFloat(newTrip.combustibleAsignado) * parseFloat(newTrip.precioPorLitro)) : null,
                 km_estimados: newTrip.kmEstimados ? parseFloat(newTrip.kmEstimados) : null,
                 folio_cliente: newTrip.folioCliente || null,
                 cliente_descarga: newTrip.clienteDescarga || null,
                 linea: newTrip.linea || 'TBS',
                 casetas_iave: newTrip.casetasIave ? parseFloat(newTrip.casetasIave) : 0,
                 gasto_alimentos: newTrip.gastoAlimentos ? parseFloat(newTrip.gastoAlimentos) : 0,
                 gasto_casetas_efectivo: newTrip.gastoCasetasEfectivo ? parseFloat(newTrip.gastoCasetasEfectivo) : 0,
                 gasto_maniobras: newTrip.gastoManiobras ? parseFloat(newTrip.gastoManiobras) : 0,
                 gasto_otros: newTrip.gastoOtros ? parseFloat(newTrip.gastoOtros) : 0,
                 rendimiento_esperado: newTrip.rendimientoEsperado ? parseFloat(newTrip.rendimientoEsperado) : null,
                 observaciones: newTrip.observaciones || null
            };

            let { error } = await supabase.from('viajes').insert(insertPayload);

            // Respaldo seguro si aún no se han creado en Supabase las columnas opcionales nuevas
            const optionalTripCols = ['fecha_inicio_ruta', 'gasto_alimentos', 'gasto_casetas_efectivo', 'gasto_maniobras', 'gasto_otros'];
            if (error && error.message && optionalTripCols.some(col => error!.message.toLowerCase().includes(col))) {
                const fallbackPayload = { ...insertPayload };
                optionalTripCols.forEach(col => { delete fallbackPayload[col]; });
                const retry = await supabase.from('viajes').insert(fallbackPayload);
                error = retry.error;
            }

            if (error) {
                console.error("Error creating trip in Supabase:", error);
                throw error;
            }
            
            // Only send notification if operator_id is present
            if (newTrip.operator_id) {
                await supabase.from('notificaciones').insert({
                    target_role: 'OPERATOR',
                    target_user_id: newTrip.operator_id,
                    title: '🚨 NUEVO VIAJE ASIGNADO',
                    message: `Cliente: ${newTrip.client} | Destino: ${newTrip.destinations[0]?.name || 'Varios'}`,
                    type: 'alert',
                    metadata: { trip_id: tripId }
                });
            }

            const createdTripObj: Trip = {
                id: tripId,
                code: finalCode,
                origin: newTrip.origin,
                originAddress: newTrip.originAddress || '',
                originMapsLink: newTrip.originMapsLink || '',
                destination: newTrip.destinations[0]?.name || 'Varias Paradas',
                destinations: newTrip.destinations,
                client: newTrip.client,
                project: newTrip.project,
                appointment: newTrip.appointment,
                fechaInicioRuta: newTrip.fechaInicioRuta || '',
                instructions: newTrip.instructions,
                indicaciones_pdf_url: newTrip.indicaciones_pdf_url || '',
                status: TripStatus.PENDING_ACCEPTANCE,
                date: newTrip.scheduledDate,
                cargoType: 'General',
                plate: newTrip.plate,
                operator_id: newTrip.operator_id,
                currentStageIndex: 0,
                hasIncident: false,
                evidence: [],
                evidenceStatus: 'NONE',
                locationHistory: [],
                extraCosts: [],
                event_log: [creationEvent],
                stage_timestamps: {},
                stage_dates: {},
                odometerStart: startOdometer || undefined,
                gastosDepositados: newTrip.gastosDepositados ? parseFloat(newTrip.gastosDepositados) : undefined,
                combustibleAsignado: newTrip.combustibleAsignado ? parseFloat(newTrip.combustibleAsignado) : undefined,
                precioPorLitro: newTrip.precioPorLitro ? parseFloat(newTrip.precioPorLitro) : undefined,
                costoTotalCombustible: (newTrip.combustibleAsignado && newTrip.precioPorLitro) ? (parseFloat(newTrip.combustibleAsignado) * parseFloat(newTrip.precioPorLitro)) : undefined,
                kmEstimados: newTrip.kmEstimados ? parseFloat(newTrip.kmEstimados) : undefined,
                folioCliente: newTrip.folioCliente || '',
                clienteDescarga: newTrip.clienteDescarga || '',
                linea: newTrip.linea || 'TBS',
                casetasIave: newTrip.casetasIave ? parseFloat(newTrip.casetasIave) : 0,
                gastoAlimentos: newTrip.gastoAlimentos ? parseFloat(newTrip.gastoAlimentos) : 0,
                gastoCasetasEfectivo: newTrip.gastoCasetasEfectivo ? parseFloat(newTrip.gastoCasetasEfectivo) : 0,
                gastoManiobras: newTrip.gastoManiobras ? parseFloat(newTrip.gastoManiobras) : 0,
                gastoOtros: newTrip.gastoOtros ? parseFloat(newTrip.gastoOtros) : 0,
                rendimientoEsperado: newTrip.rendimientoEsperado ? parseFloat(newTrip.rendimientoEsperado) : undefined,
                observaciones: newTrip.observaciones || ''
            };
            setLastCreatedTrip(createdTripObj);
            
            alert(`✅ Viaje creado y notificado correctamente. Ya puedes descargar el PDF de Asignación de Viaje desde el aviso superior o en la tabla.`);
        }
        
        setNewTrip({ 
          code: '',
          client: '', 
          project: '', 
          origin: '',
          originAddress: '',
          originMapsLink: '', 
          scheduledDate: new Date().toISOString().split('T')[0],
          appointment: '', 
          fechaInicioRuta: '',
          odometerStart: '',
          odometerAnterior: '',
          instructions: '', 
          indicaciones_pdf_url: '', 
          plate: '',
          operator_id: '',
          gastosDepositados: '',
          combustibleAsignado: '',
          precioPorLitro: '',
          kmEstimados: '',
          folioCliente: '',
          clienteDescarga: '',
          linea: 'TBS',
          casetasIave: '',
          gastoAlimentos: '',
          gastoCasetasEfectivo: '',
          gastoManiobras: '',
          gastoOtros: '',
          rendimientoEsperado: '',
          observaciones: '',
          destinations: [{ id: Date.now().toString(), name: '', mapsLink: '', destinationAddress: '', currentStageIndex: 0, status: 'PENDING' as const, instructions: '', instructions_pdf_url: '', tripNumber: '' }]
        });
        
        setEditingTripId(null);
        setActiveTab('MONITOR');
        playSound('success');

    } catch (err: any) {
        console.error("Critical error during trip creation", err);
        playSound('alert');
        alert(`Error al guardar el viaje: ${err.message}`);
    } finally {
        setIsSubmitting(false);
        isSubmittingRef.current = false;
    }
  };

  // Cálculo del rango activo de fechas
  const activeDateRange = getDateRange(dateFilterMode, customDateStart, customDateEnd);

  // Verificador flexible de estatus de viaje
  const matchesStatus = (trip: Trip, filter: string): boolean => {
    if (filter === 'ALL') return true;
    const s = (trip.status || '').toLowerCase().trim();
    if (filter === 'Por Aceptar') {
      return s === 'por aceptar' || s === 'pending_acceptance' || s === 'asignado';
    }
    if (filter === 'En Curso') {
      return s === 'en curso' || s === 'in_transit' || s === 'confirmado' || s === 'accepted';
    }
    if (filter === 'Entregando') {
      return s === 'entregando' || s === 'delivering';
    }
    if (filter === 'Regresando Vacío') {
      return s === 'regresando vacío' || s === 'regresando vacio' || s === 'returning_empty';
    }
    if (filter === 'Revisado') {
      return s === 'revisado' || s === 'reviewed' || trip.evidenceStatus === 'APPROVED';
    }
    if (filter === 'Fin de Viaje') {
      return s === 'fin de viaje' || s === 'completed' || s === 'completado';
    }
    return s === filter.toLowerCase().trim();
  };

  // Conteo en tiempo real de viajes por estatus dentro del período de fecha seleccionado
  const dateScopedTrips = trips.filter(trip => filterByDateRange(trip.date, activeDateRange));
  const statusCounts = {
    ALL: dateScopedTrips.length,
    'Por Aceptar': dateScopedTrips.filter(t => matchesStatus(t, 'Por Aceptar')).length,
    'En Curso': dateScopedTrips.filter(t => matchesStatus(t, 'En Curso')).length,
    'Entregando': dateScopedTrips.filter(t => matchesStatus(t, 'Entregando')).length,
    'Regresando Vacío': dateScopedTrips.filter(t => matchesStatus(t, 'Regresando Vacío')).length,
    'Revisado': dateScopedTrips.filter(t => matchesStatus(t, 'Revisado')).length,
    'Fin de Viaje': dateScopedTrips.filter(t => matchesStatus(t, 'Fin de Viaje')).length,
  };

  const filteredTrips = trips.filter(trip => {
    const unitEco = unitsList.find(u => u.plate === trip.plate)?.eco || '';
    const operatorName = resolveTripOperatorName(trip);
    
    const matchesSearch = trip.client.toLowerCase().includes(filterText.toLowerCase()) ||
      trip.project.toLowerCase().includes(filterText.toLowerCase()) ||
      trip.code.toLowerCase().includes(filterText.toLowerCase()) ||
      trip.plate.toLowerCase().includes(filterText.toLowerCase()) ||
      unitEco.toLowerCase().includes(filterText.toLowerCase()) ||
      operatorName.toLowerCase().includes(filterText.toLowerCase());

    const matchesDate = filterByDateRange(trip.date, activeDateRange);
    const matchesStat = matchesStatus(trip, statusFilter);

    return matchesSearch && matchesDate && matchesStat;
  });

  const filteredHistoryTrips = trips.filter(trip => {
    const matchesDate = filterByDateRange(trip.date, activeDateRange);
    const matchesStat = matchesStatus(trip, statusFilter);
    return matchesDate && matchesStat;
  });

  // =========================================================================
  // FILTROS DEDICADOS PARA EXPORTACIÓN DE BASE DE DATOS MAESTRA
  // (Por Día, Por Semana, Por Mes, Rango, Operador, Unidad/ECO, Cliente, Proyecto y Estatus)
  // =========================================================================
  const DB_MONTH_NAMES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];

  const getLocalYMD = (d: Date): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const getWeekBoundsFromDate = (ymd: string): { start: string; end: string } => {
    const parts = (ymd || getLocalYMD(new Date())).split('-').map(Number);
    const y = parts[0] || new Date().getFullYear();
    const m = parts[1] || (new Date().getMonth() + 1);
    const day = parts[2] || new Date().getDate();
    const base = new Date(y, m - 1, day);
    const dow = base.getDay();
    const diffToMonday = dow === 0 ? -6 : 1 - dow;
    const monday = new Date(y, m - 1, day + diffToMonday);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    return { start: getLocalYMD(monday), end: getLocalYMD(sunday) };
  };

  const dbDateRange: DateRangeResult = (() => {
    if (dbPeriodMode === 'DAY' && dbDayDate) {
      return { start: dbDayDate, end: dbDayDate, label: `Dia_${dbDayDate}` };
    }
    if (dbPeriodMode === 'WEEK') {
      const wb = getWeekBoundsFromDate(dbWeekAnchorDate);
      return { start: wb.start, end: wb.end, label: `Semana_${wb.start}_al_${wb.end}` };
    }
    if (dbPeriodMode === 'MONTH') {
      const mm = String(dbMonthNum).padStart(2, '0');
      const lastDay = new Date(dbMonthYear, dbMonthNum, 0).getDate();
      const start = `${dbMonthYear}-${mm}-01`;
      const end = `${dbMonthYear}-${mm}-${String(lastDay).padStart(2, '0')}`;
      return { start, end, label: `Mes_${DB_MONTH_NAMES[dbMonthNum - 1]}_${dbMonthYear}` };
    }
    if (dbPeriodMode === 'CUSTOM' && (dbCustomStart || dbCustomEnd)) {
      const label =
        dbCustomStart && dbCustomEnd
          ? `Rango_${dbCustomStart}_al_${dbCustomEnd}`
          : dbCustomStart
            ? `Desde_${dbCustomStart}`
            : `Hasta_${dbCustomEnd}`;
      return { start: dbCustomStart, end: dbCustomEnd, label };
    }
    return { start: '', end: '', label: 'Todos' };
  })();

  const dbAvailableYears: number[] = Array.from(
    new Set<number>([
      new Date().getFullYear(),
      new Date().getFullYear() - 1,
      ...trips
        .map(t => Number(String(t.date || '').slice(0, 4)))
        .filter(y => y >= 2020 && y <= 2100)
    ])
  ).sort((a, b) => b - a);

  const dbUniqueClients: string[] = Array.from(
    new Set<string>(trips.map(t => (t.client || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const dbUniqueProjects: string[] = Array.from(
    new Set<string>(trips.map(t => (t.project || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const dbUniqueOperators: string[] = Array.from(
    new Set<string>([
      ...operatorsList.filter(op => op.role !== 'ADMIN').map(op => op.name.trim()).filter(Boolean),
      ...trips.map(t => resolveTripOperatorName(t)).filter(name => name && name.toLowerCase() !== 'sin asignar')
    ])
  ).sort((a, b) => a.localeCompare(b));

  const dbUniqueUnits: { plate: string; eco: string; label: string }[] = (() => {
    const map: Record<string, { plate: string; eco: string; label: string }> = {};
    unitsList.forEach(u => {
      if (!u.plate) return;
      const key = u.plate.trim().toUpperCase();
      map[key] = {
        plate: u.plate.trim(),
        eco: u.eco || u.plate.trim(),
        label: u.eco ? `ECO ${u.eco} — ${u.plate.trim()}` : u.plate.trim()
      };
    });
    trips.forEach(t => {
      if (!t.plate) return;
      const key = t.plate.trim().toUpperCase();
      if (!map[key]) {
        map[key] = { plate: t.plate.trim(), eco: t.plate.trim(), label: t.plate.trim() };
      }
    });
    return Object.values(map).sort((a, b) => a.label.localeCompare(b.label, 'es', { numeric: true }));
  })();

  const filteredDatabaseTrips = trips.filter(trip => {
    const matchesDate = filterByDateRange(trip.date, dbDateRange);
    const matchesStat = matchesStatus(trip, statusFilter);
    const matchesClient = dbClientFilter === 'ALL' || (trip.client || '').trim() === dbClientFilter;
    const matchesProject = dbProjectFilter === 'ALL' || (trip.project || '').trim() === dbProjectFilter;

    const opName = resolveTripOperatorName(trip);
    const matchesOperator = dbOperatorFilter === 'ALL' || opName.trim().toLowerCase() === dbOperatorFilter.trim().toLowerCase();

    const matchesUnit =
      dbUnitFilter === 'ALL' ||
      (trip.plate || '').trim().toLowerCase() === dbUnitFilter.trim().toLowerCase();

    if (!matchesDate || !matchesStat || !matchesClient || !matchesProject || !matchesOperator || !matchesUnit) {
      return false;
    }

    const q = dbSearch.toLowerCase().trim();
    if (!q) return true;

    const unitEco = unitsList.find(u => u.plate === trip.plate)?.eco || '';
    return (
      (trip.code || '').toLowerCase().includes(q) ||
      (trip.folioCliente || '').toLowerCase().includes(q) ||
      (trip.client || '').toLowerCase().includes(q) ||
      (trip.project || '').toLowerCase().includes(q) ||
      (trip.origin || '').toLowerCase().includes(q) ||
      (trip.destination || '').toLowerCase().includes(q) ||
      (trip.plate || '').toLowerCase().includes(q) ||
      (trip.observaciones || '').toLowerCase().includes(q) ||
      unitEco.toLowerCase().includes(q) ||
      opName.toLowerCase().includes(q)
    );
  });

  const dbHasActiveFilters =
    dbPeriodMode !== 'ALL' ||
    statusFilter !== 'ALL' ||
    dbOperatorFilter !== 'ALL' ||
    dbUnitFilter !== 'ALL' ||
    dbClientFilter !== 'ALL' ||
    dbProjectFilter !== 'ALL' ||
    dbSearch.trim() !== '';

  const dbExportLabel = (() => {
    const parts: string[] = [dbDateRange.label];
    if (dbOperatorFilter !== 'ALL') parts.push(`Operador_${dbOperatorFilter}`);
    if (dbUnitFilter !== 'ALL') {
      const u = dbUniqueUnits.find(x => x.plate.toLowerCase() === dbUnitFilter.toLowerCase());
      parts.push(`ECO_${u?.eco || dbUnitFilter}`);
    }
    if (dbClientFilter !== 'ALL') parts.push(`Cliente_${dbClientFilter}`);
    if (dbProjectFilter !== 'ALL') parts.push(`Proyecto_${dbProjectFilter}`);
    if (statusFilter !== 'ALL') parts.push(`Estatus_${statusFilter}`);
    return parts.join('_');
  })();

  const resetAllDatabaseFilters = () => {
    setDbPeriodMode('ALL');
    setDbCustomStart('');
    setDbCustomEnd('');
    setDbOperatorFilter('ALL');
    setDbUnitFilter('ALL');
    setDbClientFilter('ALL');
    setDbProjectFilter('ALL');
    setDbSearch('');
    setStatusFilter('ALL');
  };

  const masterDbPreview = activeTab === 'DATABASE'
    ? buildMasterDatabaseRows(filteredDatabaseTrips, operatorsList, unitsList)
    : null;

  const inputStyle = "w-full bg-gray-100 border border-gray-300 text-gray-900 text-sm rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 focus:bg-white block p-3 transition-colors outline-none placeholder-gray-500";
  const labelStyle = "block text-sm font-bold text-gray-700 mb-1.5";
  
  const getLastLocation = (trip: Trip) => {
    if (!trip.locationHistory || trip.locationHistory.length === 0) return null;
    return trip.locationHistory[trip.locationHistory.length - 1];
  };

  const lastLocation = selectedTripForMonitor ? getLastLocation(selectedTripForMonitor) : null;

  const handleShareEvidence = async (trip: Trip) => {
    if (!trip.evidence || trip.evidence.length === 0) {
        alert("No hay evidencias para compartir.");
        return;
    }

    try {
        const files: File[] = [];
        for (let i = 0; i < trip.evidence.length; i++) {
            const ev = trip.evidence[i];
            const response = await fetch(ev.url);
            const blob = await response.blob();
            const file = new File([blob], `evidencia_${trip.code}_${i+1}.jpg`, { type: blob.type });
            files.push(file);
        }

        if (navigator.canShare && navigator.canShare({ files })) {
            await navigator.share({
                title: `Evidencias del viaje ${trip.code}`,
                text: `Adjunto evidencias del viaje ${trip.code} - Unidad ${trip.plate}`,
                files: files
            });
        } else {
            // Fallback: Download individually
            files.forEach(file => {
                const url = URL.createObjectURL(file);
                const a = document.createElement('a');
                a.href = url;
                a.download = file.name;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            });
            alert("Las evidencias se han descargado porque tu dispositivo no soporta compartir múltiples archivos directamente.");
        }
    } catch (error) {
        console.error("Error al compartir evidencias:", error);
        alert("Hubo un error al intentar compartir las evidencias.");
    }
  };

  const allFlatExpenses = extractFlatExpenses(trips, operatorsList, unitsList);
  const filteredFlatExpenses = allFlatExpenses.filter(e => {
    const matchCat = expenseCategoryFilter === 'ALL' || e.category === expenseCategoryFilter;
    const q = expenseSearch.toLowerCase().trim();
    const matchQuery = !q || 
      e.tripCode.toLowerCase().includes(q) ||
      e.operatorName.toLowerCase().includes(q) ||
      e.concept.toLowerCase().includes(q) ||
      e.plate.toLowerCase().includes(q) ||
      (e.eco && e.eco.toLowerCase().includes(q));
    const matchDate = filterByDateRange(e.timestamp || e.dateStr, activeDateRange);
    return matchCat && matchQuery && matchDate;
  });

  const renderDateFilterToolbar = (badgeInfo?: string) => (
    <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3 text-xs mb-4 animate-in fade-in">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-black text-slate-500 uppercase tracking-wider text-[11px] mr-1 flex items-center gap-1">
          <Calendar className="w-3.5 h-3.5 text-blue-600" /> Período:
        </span>
        {(['ALL', 'TODAY', 'YESTERDAY', 'WEEK', 'MONTH', 'CUSTOM'] as const).map((m) => {
          const labels: Record<string, string> = {
            ALL: 'Todos',
            TODAY: 'Hoy',
            YESTERDAY: 'Ayer',
            WEEK: 'Esta Semana',
            MONTH: 'Este Mes',
            CUSTOM: 'Personalizado'
          };
          const isSelected = dateFilterMode === m;
          return (
            <button
              key={m}
              type="button"
              onClick={() => {
                setDateFilterMode(m);
                if (m !== 'CUSTOM') {
                  setCustomDateStart('');
                  setCustomDateEnd('');
                }
              }}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all text-xs ${
                isSelected
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {labels[m]}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2 flex-wrap w-full lg:w-auto justify-start lg:justify-end">
        <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
          <span className="text-[10px] font-bold text-slate-400 uppercase">Desde:</span>
          <input
            type="date"
            value={customDateStart}
            onChange={(e) => {
              setCustomDateStart(e.target.value);
              setDateFilterMode('CUSTOM');
            }}
            className="bg-transparent text-slate-700 font-bold outline-none text-xs cursor-pointer"
          />
        </div>
        <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
          <span className="text-[10px] font-bold text-slate-400 uppercase">Hasta:</span>
          <input
            type="date"
            value={customDateEnd}
            onChange={(e) => {
              setCustomDateEnd(e.target.value);
              setDateFilterMode('CUSTOM');
            }}
            className="bg-transparent text-slate-700 font-bold outline-none text-xs cursor-pointer"
          />
        </div>
        {(dateFilterMode !== 'ALL' || customDateStart || customDateEnd) && (
          <button
            type="button"
            onClick={() => {
              setDateFilterMode('ALL');
              setCustomDateStart('');
              setCustomDateEnd('');
            }}
            className="text-[11px] font-bold text-rose-600 hover:text-rose-800 underline px-1.5 py-1"
            title="Quitar filtro de fecha"
          >
            Limpiar
          </button>
        )}
        {badgeInfo && (
          <span className="text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 px-2.5 py-1 rounded-lg">
            {badgeInfo}
          </span>
        )}
      </div>
    </div>
  );

  const renderStatusFilterToolbar = () => (
    <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 mb-4 flex items-center gap-2 overflow-x-auto animate-in fade-in">
      <span className="text-[11px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 px-1 shrink-0">
        <Filter className="h-3.5 w-3.5 text-blue-600" />
        Estatus:
      </span>
      {[
        { key: 'ALL', label: 'Todos', activeStyle: 'bg-slate-900 text-white', count: statusCounts.ALL },
        { key: 'Por Aceptar', label: 'Por Aceptar', activeStyle: 'bg-amber-400 text-slate-950', count: statusCounts['Por Aceptar'] },
        { key: 'En Curso', label: 'En Curso', activeStyle: 'bg-blue-600 text-white', count: statusCounts['En Curso'] },
        { key: 'Entregando', label: 'Entregando', activeStyle: 'bg-purple-600 text-white', count: statusCounts['Entregando'] },
        { key: 'Regresando Vacío', label: 'Regresando Vacío', activeStyle: 'bg-orange-500 text-white', count: statusCounts['Regresando Vacío'] },
        { key: 'Revisado', label: 'Revisado', activeStyle: 'bg-emerald-600 text-white', count: statusCounts['Revisado'] },
        { key: 'Fin de Viaje', label: 'Fin de Viaje', activeStyle: 'bg-slate-700 text-white', count: statusCounts['Fin de Viaje'] },
      ].map(st => {
        const isSelected = statusFilter === st.key;
        return (
          <button
            key={st.key}
            type="button"
            onClick={() => setStatusFilter(st.key)}
            className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              isSelected
                ? `${st.activeStyle} shadow-sm ring-2 ring-offset-1 ring-slate-400 scale-[1.02]`
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
            }`}
          >
            <span>{st.label}</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
              isSelected ? 'bg-black/25 text-white' : 'bg-slate-200 text-slate-700'
            }`}>
              {st.count}
            </span>
          </button>
        );
      })}
      {statusFilter !== 'ALL' && (
        <button
          type="button"
          onClick={() => setStatusFilter('ALL')}
          className="text-[11px] font-bold text-rose-600 hover:text-rose-800 underline ml-auto px-2 shrink-0"
        >
          Ver todos
        </button>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-100 p-4 lg:p-6 relative">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
          <div className="flex space-x-2 overflow-x-auto w-full md:w-auto pb-2 md:pb-0">
              <button onClick={() => setActiveTab('MONITOR')} className={`px-4 py-2 rounded-lg font-bold transition-colors whitespace-nowrap ${activeTab === 'MONITOR' ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>Bitácoras</button>
              <button onClick={() => setActiveTab('CREATE')} className={`px-4 py-2 rounded-lg font-bold transition-colors flex items-center whitespace-nowrap ${activeTab === 'CREATE' ? 'bg-blue-700 text-white' : 'bg-white text-blue-700 hover:bg-blue-50'}`}><Plus className="h-4 w-4 mr-2" /> Nuevo Viaje</button>
              <button onClick={() => setActiveTab('FLEET')} className={`px-4 py-2 rounded-lg font-bold transition-colors flex items-center whitespace-nowrap ${activeTab === 'FLEET' ? 'bg-orange-600 text-white' : 'bg-white text-orange-600 hover:bg-orange-50'}`}><Truck className="h-4 w-4 mr-2" /> Flota</button>
              <button onClick={() => setActiveTab('OPERATORS')} className={`px-4 py-2 rounded-lg font-bold transition-colors flex items-center whitespace-nowrap ${activeTab === 'OPERATORS' ? 'bg-indigo-600 text-white' : 'bg-white text-indigo-600 hover:bg-indigo-50'}`}><UserCog className="h-4 w-4 mr-2" /> Usuarios</button>
              <button onClick={() => setActiveTab('CLIENTS')} className={`px-4 py-2 rounded-lg font-bold transition-colors flex items-center whitespace-nowrap ${activeTab === 'CLIENTS' ? 'bg-violet-700 text-white shadow' : 'bg-white text-violet-700 hover:bg-violet-50'}`}><Building2 className="h-4 w-4 mr-2" /> Clientes</button>
              <button onClick={() => setActiveTab('EXPENSES')} className={`px-4 py-2 rounded-lg font-bold transition-colors flex items-center whitespace-nowrap ${activeTab === 'EXPENSES' ? 'bg-amber-600 text-white shadow' : 'bg-white text-amber-700 hover:bg-amber-50'}`}><DollarSign className="h-4 w-4 mr-2" /> Gastos</button>
              <button onClick={() => setActiveTab('HISTORY')} className={`px-4 py-2 rounded-lg font-bold transition-colors flex items-center whitespace-nowrap ${activeTab === 'HISTORY' ? 'bg-emerald-700 text-white' : 'bg-white text-emerald-700 hover:bg-emerald-50'}`}><Archive className="h-4 w-4 mr-2" /> Historial</button>
              <button onClick={() => setActiveTab('DATABASE')} className={`px-4 py-2 rounded-lg font-bold transition-colors flex items-center whitespace-nowrap ${activeTab === 'DATABASE' ? 'bg-cyan-700 text-white shadow' : 'bg-white text-cyan-800 hover:bg-cyan-50'}`}><Database className="h-4 w-4 mr-2" /> Base de datos</button>
          </div>
      </div>

      {activeTab === 'CLIENTS' && (
          <ClientsModule
              clients={clientsList}
              isTableMissing={clientsTableMissing}
              onSaveClient={handleSaveClientRoute}
              onBulkImportClients={handleBulkImportClients}
              onDeleteClient={handleDeleteClientRoute}
              onClose={() => setActiveTab('MONITOR')}
          />
      )}

      {activeTab === 'OPERATORS' && (
          <div className="space-y-6">
              {/* FORMULARIO DE REGISTRO DE OPERADOR */}
              <div className="bg-white rounded-xl shadow-lg border border-gray-200 max-w-3xl mx-auto overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-300">
                  <div className={`p-4 text-white flex justify-between items-center ${editingOperatorId ? 'bg-blue-600' : 'bg-indigo-600'}`}>
                      <h3 className="font-bold text-lg flex items-center">
                          {editingOperatorId ? <Pencil className="h-5 w-5 mr-2"/> : <UserCog className="h-5 w-5 mr-2" />} 
                          {editingOperatorId ? 'Actualizar Usuario' : 'Registrar Nuevo Usuario'}
                      </h3>
                      <button onClick={() => { setActiveTab('MONITOR'); handleCancelEditOperator(); }} className="hover:bg-white/20 rounded p-1 transition-colors"><X className="h-5 w-5" /></button>
                  </div>
                  <form onSubmit={handleRegisterOperator} className="p-6 space-y-5">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                          <div>
                              <label className={labelStyle}>Nombre Completo</label>
                              <div className="relative"><User className="absolute left-3 top-3 h-5 w-5 text-gray-400" /><input required type="text" className={`${inputStyle} pl-10`} placeholder="Nombre y Apellido" value={operatorData.name} onChange={e => setOperatorData({...operatorData, name: e.target.value})} /></div>
                          </div>
                          <div>
                              <label className={labelStyle}>Tipo de Rol</label>
                              <select 
                                  required 
                                  className={inputStyle} 
                                  value={operatorData.role} 
                                  onChange={e => setOperatorData({...operatorData, role: e.target.value as 'OPERATOR' | 'ADMIN'})}
                              >
                                  <option value="OPERATOR">Operador</option>
                                  <option value="ADMIN">Administrador</option>
                              </select>
                          </div>
                          
                          <div className="bg-slate-50 p-4 rounded-lg border border-slate-200 md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4">
                              <p className="md:col-span-2 text-xs font-bold text-slate-400 uppercase tracking-widest mb-1">Credenciales de Acceso</p>
                              <div>
                                  <label className={labelStyle}>Usuario (Login)</label>
                                  <div className="relative"><Users className="absolute left-3 top-3 h-5 w-5 text-indigo-400" /><input required type="text" className={`${inputStyle} pl-10 bg-white`} placeholder="juan.perez" value={operatorData.username} onChange={e => setOperatorData({...operatorData, username: e.target.value})} /></div>
                              </div>
                              <div>
                                  <label className={labelStyle}>Contraseña</label>
                                  <div className="relative">
                                      <Lock className="absolute left-3 top-3 h-5 w-5 text-indigo-400" />
                                      <input 
                                        required 
                                        type={showOperatorPass ? "text" : "password"} 
                                        className={`${inputStyle} pl-10 pr-10 bg-white`} 
                                        placeholder="******" 
                                        value={operatorData.password} 
                                        onChange={e => setOperatorData({...operatorData, password: e.target.value})} 
                                      />
                                      <button 
                                        type="button"
                                        onClick={() => setShowOperatorPass(!showOperatorPass)}
                                        className="absolute right-3 top-3 text-gray-400 hover:text-indigo-600 transition-colors"
                                      >
                                        {showOperatorPass ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                                      </button>
                                  </div>
                              </div>
                          </div>

                          <div><label className={labelStyle}>Licencia</label><div className="relative"><FileBadge className="absolute left-3 top-3 h-5 w-5 text-gray-400" /><input required={operatorData.role === 'OPERATOR'} type="text" className={`${inputStyle} pl-10`} placeholder="Num. Licencia" value={operatorData.license_number} onChange={e => setOperatorData({...operatorData, license_number: e.target.value})} /></div></div>
                          
                          {/* SELECCIÓN DE UNIDAD (CAMBIO PRINCIPAL) */}
                          <div>
                            <label className={labelStyle}>Asignar Unidad (Eco)</label>
                            <div className="relative">
                                <Truck className="absolute left-3 top-3 h-5 w-5 text-gray-400 pointer-events-none" />
                                <select 
                                    className={`${inputStyle} pl-10`} 
                                    value={operatorData.unit_number} 
                                    required={operatorData.role === 'OPERATOR'}
                                    onChange={e => {
                                        const selectedUnit = unitsList.find(u => u.eco === e.target.value);
                                        setOperatorData({
                                            ...operatorData, 
                                            unit_number: e.target.value,
                                            plate: selectedUnit ? selectedUnit.plate : operatorData.plate // Auto-asignar placa
                                        });
                                    }}
                                >
                                    <option value="">-- Seleccionar Unidad --</option>
                                    {unitsList.map(u => (
                                        <option key={u.id} value={u.eco}>{u.eco} - {u.type} ({u.plate})</option>
                                    ))}
                                </select>
                            </div>
                          </div>

                          <div>
                              <label className={labelStyle}>Placas Asignadas</label>
                              <div className="relative">
                                <CreditCard className="absolute left-3 top-3 h-5 w-5 text-gray-400" />
                                <input 
                                    required={operatorData.role === 'OPERATOR'} 
                                    type="text" 
                                    className={`${inputStyle} pl-10 bg-gray-50`} 
                                    placeholder="Placas Default" 
                                    value={operatorData.plate} 
                                    onChange={e => setOperatorData({...operatorData, plate: e.target.value})} 
                                    readOnly={!!operatorData.unit_number} // Solo lectura si viene de unidad
                                />
                              </div>
                          </div>
                      </div>
                      
                      <div className="flex gap-3 pt-4">
                          {editingOperatorId && (
                              <button type="button" onClick={handleCancelEditOperator} className="flex-1 bg-slate-100 text-slate-500 font-bold py-3 rounded-xl hover:bg-slate-200 transition-all">CANCELAR</button>
                          )}
                          <button type="submit" disabled={isSubmitting} className={`flex-1 text-white font-bold py-3 rounded-xl shadow-md transition-all ${isSubmitting ? 'bg-gray-400' : editingOperatorId ? 'bg-blue-600 hover:bg-blue-700' : 'bg-indigo-600 hover:bg-indigo-700'}`}>
                              {isSubmitting ? <Loader className="h-5 w-5 animate-spin mx-auto"/> : editingOperatorId ? 'ACTUALIZAR OPERADOR' : 'REGISTRAR OPERADOR'}
                          </button>
                      </div>
                  </form>
              </div>

              {/* LISTA DE OPERADORES */}
              <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                  <div className="bg-slate-50 px-6 py-4 border-b border-gray-200 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                      <div>
                          <h3 className="font-bold text-slate-800">Base de Datos de Usuarios ({operatorsList.length})</h3>
                          <p className="text-xs text-slate-500">Directorio oficial de operadores y administradores</p>
                      </div>
                      <div className="flex items-center gap-2">
                          <button
                              type="button"
                              onClick={() => exportOperatorsExcel(operatorsList)}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-sm transition active:scale-95"
                              title="Descargar directorio de usuarios en Excel"
                          >
                              <FileSpreadsheet className="h-4 w-4" />
                              <span>Excel</span>
                          </button>
                          <button
                              type="button"
                              onClick={() => exportOperatorsPDF(operatorsList)}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg shadow-sm transition active:scale-95"
                              title="Descargar directorio de usuarios en PDF"
                          >
                              <FileText className="h-4 w-4" />
                              <span>PDF</span>
                          </button>
                      </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-200">
                        <thead className="bg-gray-50"><tr><th className="px-6 py-3 text-left text-xs font-black text-gray-500 uppercase">Nombre</th><th className="px-6 py-3 text-left text-xs font-black text-gray-500 uppercase">Usuario</th><th className="px-6 py-3 text-left text-xs font-black text-gray-500 uppercase">Rol</th><th className="px-6 py-3 text-left text-xs font-black text-gray-500 uppercase">Licencia / Eco</th><th className="px-6 py-3 text-right text-xs font-black text-gray-500 uppercase">Acciones</th></tr></thead>
                        <tbody className="bg-white divide-y divide-gray-200">
                            {operatorsList.length === 0 ? (
                                <tr><td colSpan={5} className="px-6 py-8 text-center text-slate-400">No hay usuarios registrados</td></tr>
                            ) : (
                                operatorsList.map((op) => (
                                    <tr key={op.id} className="hover:bg-slate-50 transition-colors">
                                        <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-slate-900">{op.name}</td>
                                        <td className="px-6 py-4 whitespace-nowrap text-sm text-indigo-600 font-medium">{op.username || '---'}</td>
                                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500"><span className={`px-2 py-1 rounded text-xs font-bold ${op.role === 'ADMIN' ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'}`}>{op.role === 'ADMIN' ? 'ADMIN' : 'OPERADOR'}</span></td>
                                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-600">{op.role === 'ADMIN' ? 'N/A' : `${op.license_number || 'N/A'} - ${op.unit_number || op.plate || 'N/A'}`}</td>
                                        <td className="px-6 py-4 whitespace-nowrap text-right">
                                            <div className="flex justify-end gap-2">
                                                <button onClick={() => handleEditOperator(op)} className="p-2 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100 transition-colors" title="Editar"><Pencil className="h-4 w-4" /></button>
                                                <button onClick={() => handleDeleteOperator(op.id)} className="p-2 bg-red-50 text-red-600 rounded-lg hover:bg-red-100 transition-colors" title="Eliminar"><Trash2 className="h-4 w-4" /></button>
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                  </div>
              </div>
          </div>
      )}

      {activeTab === 'FLEET' && (
          <div className="space-y-6">
              {/* FORMULARIO DE REGISTRO DE UNIDAD */}
              <div className="bg-white rounded-xl shadow-lg border border-gray-200 max-w-2xl mx-auto overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-300">
                  <div className={`p-4 text-white flex justify-between items-center ${editingUnitId ? 'bg-blue-600' : 'bg-orange-600'}`}>
                      <h3 className="font-bold text-lg flex items-center">
                          {editingUnitId ? <Pencil className="h-5 w-5 mr-2"/> : <Truck className="h-5 w-5 mr-2" />} 
                          {editingUnitId ? 'Actualizar Unidad' : 'Registrar Unidad'}
                      </h3>
                      <button onClick={() => { setActiveTab('MONITOR'); handleCancelEditUnit(); }} className="hover:bg-white/20 rounded p-1 transition-colors"><X className="h-5 w-5" /></button>
                  </div>
                  <form onSubmit={handleRegisterUnit} className="p-6 space-y-5">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                          <div><label className={labelStyle}>Número Económico (Eco)</label><div className="relative"><Hash className="absolute left-3 top-3 h-5 w-5 text-gray-400" /><input required type="text" className={`${inputStyle} pl-10`} placeholder="Ej. ECO-25" value={unitData.eco} onChange={e => setUnitData({...unitData, eco: e.target.value})} /></div></div>
                          <div><label className={labelStyle}>Placas</label><div className="relative"><CreditCard className="absolute left-3 top-3 h-5 w-5 text-gray-400" /><input required type="text" className={`${inputStyle} pl-10`} placeholder="Ej. 123-ABC" value={unitData.plate} onChange={e => setUnitData({...unitData, plate: e.target.value})} /></div></div>
                          <div><label className={labelStyle}>Tipo de Unidad</label><select className={inputStyle} value={unitData.type} onChange={e => setUnitData({...unitData, type: e.target.value})}><option value="Camioneta">Camioneta</option><option value="Van">Van</option><option value="Torton">Torton</option><option value="Trailer">Trailer</option><option value="Rabón">Rabón</option></select></div>
                          <div><label className={labelStyle}>Tipo de Caja</label><div className="relative"><Box className="absolute left-3 top-3 h-5 w-5 text-gray-400" /><select className={`${inputStyle} pl-10`} value={unitData.box_type} onChange={e => setUnitData({...unitData, box_type: e.target.value})}><option value="Caja Seca">Caja Seca</option><option value="Refrigerada">Refrigerada</option><option value="Plataforma">Plataforma</option><option value="Redilas">Redilas</option></select></div></div>
                          <div>
                            <label className={labelStyle}>Odómetro Actual (KM)</label>
                            <div className="relative">
                                <Gauge className="absolute left-3 top-3 h-5 w-5 text-gray-400" />
                                <input 
                                    required 
                                    type="number" 
                                    className={`${inputStyle} pl-10`} 
                                    placeholder="Ej. 154000" 
                                    value={unitData.current_odometer} 
                                    onChange={e => setUnitData({...unitData, current_odometer: e.target.value})} 
                                />
                            </div>
                            <p className="text-[10px] text-slate-400 mt-1 font-medium">* Este valor se usará como base para el cálculo de combustible del operador.</p>
                          </div>
                          <div>
                            <label className={labelStyle}>Rendimiento Esperado (KM/L) <span className="text-xs font-normal text-slate-400">(Opcional)</span></label>
                            <div className="relative">
                                <Fuel className="absolute left-3 top-3 h-5 w-5 text-gray-400" />
                                <input 
                                    type="number"
                                    step="0.1"
                                    className={`${inputStyle} pl-10`} 
                                    placeholder="Ej. 4.5" 
                                    value={unitData.expected_yield} 
                                    onChange={e => setUnitData({...unitData, expected_yield: e.target.value})} 
                                />
                            </div>
                          </div>
                      </div>
                      
                      <div className="flex gap-3">
                          {editingUnitId && (
                              <button type="button" onClick={handleCancelEditUnit} className="flex-1 bg-slate-100 text-slate-500 font-bold py-3 rounded-xl hover:bg-slate-200 transition-all">CANCELAR</button>
                          )}
                          <button type="submit" disabled={isSubmitting} className={`flex-1 text-white font-bold py-3 rounded-xl shadow-md transition-all ${isSubmitting ? 'bg-gray-400' : editingUnitId ? 'bg-blue-600 hover:bg-blue-700' : 'bg-orange-600 hover:bg-orange-700'}`}>
                              {isSubmitting ? <Loader className="h-5 w-5 animate-spin mx-auto"/> : editingUnitId ? 'ACTUALIZAR UNIDAD' : 'GUARDAR UNIDAD'}
                          </button>
                      </div>
                  </form>
              </div>

              {/* LISTA DE UNIDADES */}
              <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                  <div className="bg-slate-50 px-6 py-4 border-b border-gray-200 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                      <div>
                          <h3 className="font-bold text-slate-800">Parque Vehicular Registrado ({unitsList.length})</h3>
                          <p className="text-xs text-slate-500">Inventario y estado de odómetros de la flota</p>
                      </div>
                      <div className="flex items-center gap-2">
                          <button
                              type="button"
                              onClick={() => exportFleetExcel(unitsList)}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-sm transition active:scale-95"
                              title="Descargar flota vehicular en Excel"
                          >
                              <FileSpreadsheet className="h-4 w-4" />
                              <span>Excel</span>
                          </button>
                          <button
                              type="button"
                              onClick={() => exportFleetPDF(unitsList)}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg shadow-sm transition active:scale-95"
                              title="Descargar flota vehicular en PDF"
                          >
                              <FileText className="h-4 w-4" />
                              <span>PDF</span>
                          </button>
                      </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-gray-200">
                        <thead className="bg-gray-50"><tr><th className="px-6 py-3 text-left text-xs font-black text-gray-500 uppercase">Eco</th><th className="px-6 py-3 text-left text-xs font-black text-gray-500 uppercase">Placas</th><th className="px-6 py-3 text-left text-xs font-black text-gray-500 uppercase">Tipo</th><th className="px-6 py-3 text-left text-xs font-black text-gray-500 uppercase">Rendimiento</th><th className="px-6 py-3 text-left text-xs font-black text-gray-500 uppercase">Odómetro</th><th className="px-6 py-3 text-right text-xs font-black text-gray-500 uppercase">Acciones</th></tr></thead>
                        <tbody className="bg-white divide-y divide-gray-200">
                            {unitsList.length === 0 ? (
                                <tr><td colSpan={6} className="px-6 py-8 text-center text-slate-400">No hay unidades registradas</td></tr>
                            ) : (
                                unitsList.map((u) => (
                                    <tr key={u.id} className="hover:bg-slate-50 transition-colors">
                                        <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-slate-900">{u.eco}</td>
                                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-600">{u.plate}</td>
                                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-600">{u.type} / {u.box_type}</td>
                                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-600 font-semibold">{u.expected_yield ? `${u.expected_yield} km/L` : '---'}</td>
                                        <td className="px-6 py-4 whitespace-nowrap text-sm font-mono text-slate-800 bg-slate-50">{u.current_odometer ? `${u.current_odometer} km` : '---'}</td>
                                        <td className="px-6 py-4 whitespace-nowrap text-right">
                                            <div className="flex justify-end gap-2">
                                                <button onClick={() => handleEditUnit(u)} className="p-2 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100 transition-colors" title="Editar"><Pencil className="h-4 w-4" /></button>
                                                <button onClick={() => handleDeleteUnit(u.id)} className="p-2 bg-red-50 text-red-600 rounded-lg hover:bg-red-100 transition-colors" title="Eliminar"><Trash2 className="h-4 w-4" /></button>
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                  </div>
              </div>
          </div>
      )}

      {/* Resto de tabs (CREATE, HISTORY, MONITOR) ... */}
      
      {activeTab === 'CREATE' && (() => {
          // Datos sincronizados del Catálogo de Clientes para autollenado rápido
          const uniqueClientRecord: Record<string, string> = {};
          clientsList.forEach(c => {
              const clean = (c.cliente || '').trim();
              if (clean && !uniqueClientRecord[clean.toLowerCase()]) {
                  uniqueClientRecord[clean.toLowerCase()] = clean;
              }
          });
          const uniqueCatalogClients: string[] = Object.values(uniqueClientRecord).sort((a, b) =>
              a.localeCompare(b, 'es')
          );

          const activeClientKey = (newTrip.client || '').trim().toLowerCase();
          const activeProjectKey = (newTrip.project || '').trim().toLowerCase();

          const clientMatchedRoutes = activeClientKey
              ? clientsList.filter(c => (c.cliente || '').trim().toLowerCase() === activeClientKey)
              : [];

          const projectRecord: Record<string, string> = {};
          clientMatchedRoutes.forEach(c => {
              const clean = (c.proyecto || '').trim();
              if (clean && !projectRecord[clean.toLowerCase()]) {
                  projectRecord[clean.toLowerCase()] = clean;
              }
          });
          const clientProjects: string[] = Object.values(projectRecord);

          const scopedRoutes =
              activeProjectKey && clientMatchedRoutes.some(c => (c.proyecto || '').trim().toLowerCase() === activeProjectKey)
                  ? clientMatchedRoutes.filter(c => (c.proyecto || '').trim().toLowerCase() === activeProjectKey)
                  : clientMatchedRoutes;

          const dedupeOrigins = (routes: ClientRoute[]): ClientRoute[] => {
              const seen: Record<string, ClientRoute> = {};
              routes.forEach(r => {
                  const k = `${(r.lugar_carga || '').trim().toLowerCase()}|${(r.direccion_carga || '').trim().toLowerCase()}`;
                  if ((r.lugar_carga || r.direccion_carga) && !seen[k]) {
                      seen[k] = r;
                  }
              });
              return Object.values(seen);
          };

          const dedupeDestinations = (routes: ClientRoute[]): ClientRoute[] => {
              const seen: Record<string, ClientRoute> = {};
              routes.forEach(r => {
                  const k = `${(r.lugar_descarga || '').trim().toLowerCase()}|${(r.direccion_descarga || '').trim().toLowerCase()}`;
                  if ((r.lugar_descarga || r.direccion_descarga) && !seen[k]) {
                      seen[k] = r;
                  }
              });
              return Object.values(seen);
          };

          const clientOriginOptions = dedupeOrigins(scopedRoutes);
          const allOtherOriginOptions = dedupeOrigins(
              clientsList.filter(c => (c.cliente || '').trim().toLowerCase() !== activeClientKey)
          );

          const clientDestOptions = dedupeDestinations(scopedRoutes);
          const allOtherDestOptions = dedupeDestinations(
              clientsList.filter(c => (c.cliente || '').trim().toLowerCase() !== activeClientKey)
          );

          const handleSelectSyncedClient = (selectedName: string) => {
              const clean = selectedName.trim();
              if (!clean) {
                  setNewTrip(prev => ({ ...prev, client: '' }));
                  return;
              }
              const routes = clientsList.filter(c => (c.cliente || '').trim().toLowerCase() === clean.toLowerCase());
              const projs = Array.from(new Set(routes.map(r => (r.proyecto || '').trim()).filter(Boolean)));
              const origins = dedupeOrigins(routes);
              const dests = dedupeDestinations(routes);

              setNewTrip(prev => {
                  const autoProject = projs.length === 1 ? projs[0] : (projs.length > 0 && !prev.project ? projs[0] : prev.project);
                  const autoOrigin = origins.length === 1 ? origins[0] : null;
                  const nextDestinations = [...prev.destinations];
                  // Si el cliente solo tiene 1 destino registrado y la Parada #1 está vacía, llenarla automáticamente
                  if (dests.length === 1 && nextDestinations.length > 0 && !nextDestinations[0].name.trim()) {
                      nextDestinations[0] = {
                          ...nextDestinations[0],
                          name: dests[0].lugar_descarga || '',
                          destinationAddress: dests[0].direccion_descarga || '',
                          mapsLink: dests[0].maps_descarga || nextDestinations[0].mapsLink || ''
                      };
                  }
                  return {
                      ...prev,
                      client: clean,
                      project: autoProject,
                      origin: autoOrigin ? (autoOrigin.lugar_carga || prev.origin) : prev.origin,
                      originAddress: autoOrigin ? (autoOrigin.direccion_carga || prev.originAddress) : prev.originAddress,
                      originMapsLink: autoOrigin ? (autoOrigin.maps_carga || prev.originMapsLink) : prev.originMapsLink,
                      instructions:
                          dests.length === 1 && dests[0].contacto_descarga && !prev.instructions
                              ? dests[0].contacto_descarga
                              : prev.instructions,
                      destinations: nextDestinations
                  };
              });
          };

          const handleSelectSyncedOrigin = (routeId: string) => {
              const found = clientsList.find(c => c.id === routeId);
              if (!found) return;
              setNewTrip(prev => ({
                  ...prev,
                  origin: found.lugar_carga || prev.origin,
                  originAddress: found.direccion_carga || '',
                  originMapsLink: found.maps_carga || prev.originMapsLink || ''
              }));
          };

          const handleSelectSyncedDestination = (destId: string, idx: number, routeId: string) => {
              const found = clientsList.find(c => c.id === routeId);
              if (!found) return;
              setNewTrip(prev => ({
                  ...prev,
                  instructions:
                      idx === 0 && found.contacto_descarga && !prev.instructions
                          ? found.contacto_descarga
                          : prev.instructions,
                  destinations: prev.destinations.map(d =>
                      d.id === destId
                          ? {
                                ...d,
                                name: found.lugar_descarga || d.name,
                                destinationAddress: found.direccion_descarga || '',
                                mapsLink: found.maps_descarga || d.mapsLink || '',
                                instructions:
                                    idx > 0 && found.contacto_descarga && !d.instructions
                                        ? found.contacto_descarga
                                        : d.instructions
                            }
                          : d
                  )
              }));
          };

          return (
          <div className="bg-white rounded-xl shadow-lg border border-gray-200 max-w-2xl mx-auto overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-300">
              <div className="bg-blue-700 p-4 text-white flex justify-between items-center"><h3 className="font-bold text-lg flex items-center">{editingTripId ? <Pencil className="h-5 w-5 mr-2" /> : <Plus className="h-5 w-5 mr-2" />} {editingTripId ? 'Actualizar Viaje' : 'Nuevo Viaje'}</h3><button onClick={handleCancelEditTrip} className="hover:bg-blue-600 rounded p-1 transition-colors"><X className="h-5 w-5" /></button></div>
              <form onSubmit={handleCreateTrip} className="p-6 space-y-5">
                  <div className="space-y-4">
                      {/* Selector sincronizado del catálogo de Clientes */}
                      {uniqueCatalogClients.length > 0 && (
                        <div className="bg-violet-50 border border-violet-200 rounded-xl p-3.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                                <label className="text-[11px] font-black text-violet-900 uppercase tracking-wider flex items-center gap-1.5">
                                    <Building2 className="h-4 w-4 text-violet-700" />
                                    <span>Autollenado rápido desde Catálogo de Clientes</span>
                                </label>
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('CLIENTS')}
                                    className="text-[11px] font-bold text-violet-700 hover:text-violet-900 underline"
                                >
                                    Administrar catálogo
                                </button>
                            </div>
                            <select
                                className="w-full px-3 py-2 bg-white border border-violet-300 rounded-lg text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-violet-500"
                                value={uniqueCatalogClients.find(n => n.toLowerCase() === activeClientKey) || ''}
                                onChange={e => handleSelectSyncedClient(e.target.value)}
                            >
                                <option value="">-- Seleccionar cliente registrado (o escribe uno manualmente abajo) --</option>
                                {uniqueCatalogClients.map(clientName => {
                                    const count = dedupeDestinations(
                                        clientsList.filter(c => c.cliente.trim().toLowerCase() === clientName.toLowerCase())
                                    ).length;
                                    return (
                                        <option key={clientName} value={clientName}>
                                            {clientName} ({count} {count === 1 ? 'destino registrado' : 'destinos registrados'})
                                        </option>
                                    );
                                })}
                            </select>
                            {clientMatchedRoutes.length > 0 && (
                                <p className="text-[11px] text-violet-800 font-semibold">
                                    Sincronizado: {clientOriginOptions.length} lugar(es) de carga y {clientDestOptions.length} dirección(es) de descarga disponibles abajo.
                                </p>
                            )}
                        </div>
                      )}

                      <datalist id="trip-clients-datalist">
                          {uniqueCatalogClients.map(c => <option key={c} value={c} />)}
                      </datalist>
                      <datalist id="trip-projects-datalist">
                          {clientProjects.map(p => <option key={p} value={p} />)}
                      </datalist>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div><label className={labelStyle}>Número de Viaje / Folio</label><div className="relative"><Hash className="absolute left-3 top-3 h-5 w-5 text-gray-400" /><input required type="text" className={`${inputStyle} pl-10`} placeholder="Ej. VIA-12345" value={newTrip.code} onChange={e => setNewTrip({...newTrip, code: e.target.value})} /></div></div>
                        <div><label className={labelStyle}>Folio Cliente <span className="text-xs font-normal text-slate-400">(Opcional)</span></label><input type="text" className={inputStyle} placeholder="Ej. 6699-CONSU-1384" value={newTrip.folioCliente} onChange={e => setNewTrip({...newTrip, folioCliente: e.target.value})} /></div>
                        <div>
                            <label className={labelStyle}>Cliente</label>
                            <input
                                required
                                list="trip-clients-datalist"
                                type="text"
                                className={inputStyle}
                                placeholder="Ej. IEPSA, Talleres Gráficos de México..."
                                value={newTrip.client}
                                onChange={e => {
                                    const val = e.target.value;
                                    const exact = uniqueCatalogClients.find(n => n.toLowerCase() === val.trim().toLowerCase());
                                    if (exact) {
                                        handleSelectSyncedClient(exact);
                                    } else {
                                        setNewTrip({ ...newTrip, client: val });
                                    }
                                }}
                            />
                        </div>
                        <div>
                            <label className={labelStyle}>Proyecto</label>
                            <input
                                required
                                list="trip-projects-datalist"
                                type="text"
                                className={inputStyle}
                                placeholder="Ej. SEP CURRICULARES"
                                value={newTrip.project}
                                onChange={e => setNewTrip({...newTrip, project: e.target.value})}
                            />
                            {clientProjects.length > 1 && (
                                <div className="flex flex-wrap gap-1.5 mt-1.5">
                                    {clientProjects.map(proj => (
                                        <button
                                            key={proj}
                                            type="button"
                                            onClick={() => setNewTrip(prev => ({ ...prev, project: proj }))}
                                            className={`px-2 py-0.5 rounded text-[10px] font-bold border transition ${
                                                newTrip.project.trim().toLowerCase() === proj.toLowerCase()
                                                    ? 'bg-violet-700 text-white border-violet-700'
                                                    : 'bg-violet-50 text-violet-800 border-violet-200 hover:bg-violet-100'
                                            }`}
                                        >
                                            {proj}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                        <div><label className={labelStyle}>Cliente Descarga <span className="text-xs font-normal text-slate-400">(Opcional)</span></label><input type="text" className={inputStyle} placeholder="Ej. Tlalnepantla / Coyoacán" value={newTrip.clienteDescarga} onChange={e => setNewTrip({...newTrip, clienteDescarga: e.target.value})} /></div>
                        <div><label className={labelStyle}>Línea <span className="text-xs font-normal text-slate-400">(Opcional)</span></label><input type="text" className={inputStyle} placeholder="Ej. TBS" value={newTrip.linea} onChange={e => setNewTrip({...newTrip, linea: e.target.value})} /></div>
                      </div>
                      <div className="md:col-span-2 bg-slate-50 p-4 rounded-lg border border-slate-200">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                              <h4 className="text-sm font-black text-slate-800 uppercase tracking-wider flex items-center">
                                  <Box className="h-4 w-4 mr-2 text-red-600" /> ORIGEN DE CARGA
                              </h4>
                              {(clientOriginOptions.length > 0 || allOtherOriginOptions.length > 0) && (
                                  <select
                                      className="px-2.5 py-1.5 bg-white border border-violet-300 rounded-lg text-xs font-bold text-violet-900 outline-none focus:ring-2 focus:ring-violet-500 max-w-full sm:max-w-xs"
                                      value=""
                                      onChange={e => handleSelectSyncedOrigin(e.target.value)}
                                  >
                                      <option value="">
                                          {clientOriginOptions.length > 0
                                              ? `Elegir carga de ${newTrip.client} (${clientOriginOptions.length})...`
                                              : 'Elegir dirección de carga del catálogo...'}
                                      </option>
                                      {clientOriginOptions.length > 0 && (
                                          <optgroup label={`Carga registrada — ${newTrip.client}`}>
                                              {clientOriginOptions.map(o => (
                                                  <option key={o.id} value={o.id}>
                                                      {o.lugar_carga} — {(o.direccion_carga || '').slice(0, 55)}
                                                  </option>
                                              ))}
                                          </optgroup>
                                      )}
                                      {allOtherOriginOptions.length > 0 && (
                                          <optgroup label="Otras direcciones de carga registradas">
                                              {allOtherOriginOptions.map(o => (
                                                  <option key={o.id} value={o.id}>
                                                      [{o.cliente}] {o.lugar_carga} — {(o.direccion_carga || '').slice(0, 45)}
                                                  </option>
                                              ))}
                                          </optgroup>
                                      )}
                                  </select>
                              )}
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <div>
                                  <label className={labelStyle}>Nombre del Lugar</label>
                                  <div className="relative"><Building2 className="absolute left-3 top-3 h-5 w-5 text-gray-400" /><input required type="text" className={`${inputStyle} pl-10`} placeholder="Ej. CEDIS Tultitlán" value={newTrip.origin} onChange={e => setNewTrip({...newTrip, origin: e.target.value})} /></div>
                              </div>
                              <div>
                                  <label className={labelStyle}>Dirección</label>
                                  <div className="relative"><MapPin className="absolute left-3 top-3 h-5 w-5 text-gray-400" /><input type="text" className={`${inputStyle} pl-10`} placeholder="Calle, Número, Colonia..." value={newTrip.originAddress} onChange={e => setNewTrip({...newTrip, originAddress: e.target.value})} /></div>
                              </div>
                              <div className="md:col-span-2">
                                  <label className={labelStyle}>Link Google Maps</label>
                                  <div className="relative"><Link className="absolute left-3 top-3 h-5 w-5 text-gray-400" /><input type="url" className={`${inputStyle} pl-10`} placeholder="https://maps.app.goo.gl/..." value={newTrip.originMapsLink} onChange={e => setNewTrip({...newTrip, originMapsLink: e.target.value})} /></div>
                              </div>
                          </div>
                      </div>
                      <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                            <label className={labelStyle}>Fecha de Carga</label>
                            <div className="relative">
                                <Calendar className="absolute left-3 top-3 h-5 w-5 text-gray-400 pointer-events-none" />
                                <input 
                                    required 
                                    type="date" 
                                    className={`${inputStyle} pl-10`} 
                                    value={newTrip.scheduledDate} 
                                    onChange={e => setNewTrip({...newTrip, scheduledDate: e.target.value})} 
                                />
                            </div>
                        </div>
                        <div>
                            <label className={labelStyle}>Hora de Carga</label>
                            <input required type="time" className={inputStyle} value={newTrip.appointment} onChange={e => setNewTrip({...newTrip, appointment: e.target.value})} />
                        </div>
                        <div>
                            <label className={labelStyle}>Odómetro Inicial (KM)</label>
                            <div className="relative">
                                <Gauge className="absolute left-3 top-3 h-5 w-5 text-gray-400" />
                                <input 
                                    type="number" 
                                    className={`${inputStyle} pl-10`} 
                                    placeholder="Opcional" 
                                    value={newTrip.odometerStart} 
                                    onChange={e => setNewTrip({...newTrip, odometerStart: e.target.value})} 
                                />
                            </div>
                        </div>
                      </div>
                      <div className="md:col-span-2">
                          <label className={labelStyle}>
                              Fecha y Hora de Inicio de Ruta <span className="text-xs font-normal text-slate-400">(Opcional — aparece en el PDF de Asignación de Viaje)</span>
                          </label>
                          <div className="relative">
                              <Clock className="absolute left-3 top-3 h-5 w-5 text-gray-400 pointer-events-none" />
                              <input
                                  type="datetime-local"
                                  className={`${inputStyle} pl-10`}
                                  value={newTrip.fechaInicioRuta}
                                  onChange={e => setNewTrip({ ...newTrip, fechaInicioRuta: e.target.value })}
                              />
                          </div>
                      </div>
                  </div>

                  <div className="space-y-4 pt-4 border-t border-gray-100">
                    <div className="bg-slate-50 -mx-6 px-6 py-3 border-y border-gray-100">
                      <h4 className="text-sm font-black text-slate-800 uppercase tracking-wider flex items-center">
                        <Navigation className="h-4 w-4 mr-2 text-blue-600" /> DESTINOS / PARADAS
                      </h4>
                    </div>

                    <div className="space-y-4">
                      {newTrip.destinations.map((dest, idx) => (
                        <div key={dest.id} className="bg-white p-4 rounded-xl border-2 border-slate-200 relative group animate-in slide-in-from-right-2 duration-200 shadow-sm">
                          <div className="absolute -left-3 top-4 w-8 h-8 bg-slate-800 text-white text-xs font-black rounded-full flex items-center justify-center shadow-lg border-2 border-white">#{idx + 1}</div>
                          {newTrip.destinations.length > 1 && (
                            <button 
                              type="button" 
                              onClick={() => handleRemoveDestination(dest.id)}
                              className="absolute -right-2 -top-2 bg-red-100 text-red-600 p-1.5 rounded-full border border-red-200 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-200"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}

                          <div className="space-y-3 ml-2">
                              {/* Selector rápido sincronizado de Dirección de Descarga */}
                              {(clientDestOptions.length > 0 || allOtherDestOptions.length > 0) && (
                                <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-2.5">
                                    <label className="text-[10px] font-black text-blue-900 uppercase mb-1 block">
                                        {clientDestOptions.length > 0
                                            ? `Dirección de descarga sincronizada (${newTrip.client} — ${clientDestOptions.length} disponibles)`
                                            : 'Seleccionar dirección de descarga del catálogo de Clientes'}
                                    </label>
                                    <select
                                        className="w-full px-3 py-1.5 bg-white border border-blue-300 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                                        value=""
                                        onChange={e => handleSelectSyncedDestination(dest.id, idx, e.target.value)}
                                    >
                                        <option value="">-- Elegir destino registrado para autollenar Parada #{idx + 1} --</option>
                                        {clientDestOptions.length > 0 && (
                                            <optgroup label={`Destinos de ${newTrip.client}`}>
                                                {clientDestOptions.map(dOpt => (
                                                    <option key={dOpt.id} value={dOpt.id}>
                                                        {dOpt.lugar_descarga} — {(dOpt.direccion_descarga || '').slice(0, 65)}
                                                    </option>
                                                ))}
                                            </optgroup>
                                        )}
                                        {allOtherDestOptions.length > 0 && (
                                            <optgroup label="Destinos de otros clientes del catálogo">
                                                {allOtherDestOptions.map(dOpt => (
                                                    <option key={dOpt.id} value={dOpt.id}>
                                                        [{dOpt.cliente}] {dOpt.lugar_descarga} — {(dOpt.direccion_descarga || '').slice(0, 50)}
                                                    </option>
                                                ))}
                                            </optgroup>
                                        )}
                                    </select>
                                </div>
                              )}

                              <div>
                                  <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">PARADA #{idx+1}: DESTINO (NOMBRE)</label>
                                  <input required type="text" className={inputStyle} placeholder="Ej. Planta Ford Izcalli" value={dest.name} onChange={e => updateDestination(dest.id, 'name', e.target.value)} />
                              </div>
                              <div>
                                  <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">DIRECCIÓN DESTINO</label>
                                  <input type="text" className={inputStyle} placeholder="Calle, Número, Colonia..." value={dest.destinationAddress || ''} onChange={e => updateDestination(dest.id, 'destinationAddress', e.target.value)} />
                              </div>
                              <div>
                                  <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">DESTINO (LINK MAPS)</label>
                                  <div className="relative">
                                      <Link className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
                                      <input type="url" className={`${inputStyle} pl-9`} placeholder="https://maps.app.goo.gl/..." value={dest.mapsLink} onChange={e => updateDestination(dest.id, 'mapsLink', e.target.value)} />
                                  </div>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                  <div>
                                      <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">FECHA</label>
                                      <input type="date" className={inputStyle} value={dest.date || ''} onChange={e => updateDestination(dest.id, 'date', e.target.value)} />
                                  </div>
                                  <div>
                                      <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">HORA DE LA CITA</label>
                                      <input type="time" className={inputStyle} value={dest.appointment || ''} onChange={e => updateDestination(dest.id, 'appointment', e.target.value)} />
                                  </div>
                              </div>
                          </div>

                          {idx === 0 ? (
                            <div className="mt-4 pt-4 border-t border-gray-100">
                                <label className={labelStyle}>Indicaciones Generales / Contacto y Teléfono (Viaje Principal)</label>
                                <div className="flex gap-2">
                                    <input className={inputStyle} placeholder="Ej. Nombre: Contacto, Número: 5512345678, Puerta 4..." value={newTrip.instructions} onChange={e => setNewTrip({...newTrip, instructions: e.target.value})} />
                                    <label className="shrink-0 bg-slate-100 border border-gray-300 p-3 rounded-lg cursor-pointer hover:bg-slate-200 transition-colors flex items-center justify-center">
                                    <Paperclip className={`h-5 w-5 ${newTrip.indicaciones_pdf_url ? 'text-green-600' : 'text-gray-500'}`} />
                                    <input type="file" accept="application/pdf" className="hidden" onChange={(e) => handlePdfUpload(e, 'GENERAL')} />
                                    </label>
                                </div>
                                {uploadingPdfId === 'GENERAL' && <p className="text-[10px] text-blue-600 font-bold mt-1 animate-pulse">Subiendo PDF...</p>}
                                {newTrip.indicaciones_pdf_url && <p className="text-[10px] text-green-600 font-bold mt-1 flex items-center"><Check className="h-3 w-3 mr-1" /> PDF Adjuntado Correctamente</p>}
                            </div>
                          ) : (
                            <div className="mt-4 pt-4 border-t border-gray-100">
                                <label className={labelStyle}>Indicaciones / Contacto y Teléfono (Parada #{idx + 1})</label>
                                <div className="flex gap-2">
                                    <input
                                      className={inputStyle}
                                      placeholder="Ej. Nombre: Contacto de entrega, Número: 6671234567..."
                                      value={dest.instructions || ''}
                                      onChange={e => updateDestination(dest.id, 'instructions', e.target.value)}
                                    />
                                    <label className="shrink-0 bg-slate-100 border border-gray-300 p-3 rounded-lg cursor-pointer hover:bg-slate-200 transition-colors flex items-center justify-center" title={`Adjuntar PDF de indicaciones para Parada #${idx + 1}`}>
                                      <Paperclip className={`h-5 w-5 ${dest.instructions_pdf_url ? 'text-green-600' : 'text-gray-500'}`} />
                                      <input type="file" accept="application/pdf" className="hidden" onChange={(e) => handlePdfUpload(e, dest.id)} />
                                    </label>
                                </div>
                                {uploadingPdfId === dest.id && <p className="text-[10px] text-blue-600 font-bold mt-1 animate-pulse">Subiendo PDF...</p>}
                                {dest.instructions_pdf_url && <p className="text-[10px] text-green-600 font-bold mt-1 flex items-center"><Check className="h-3 w-3 mr-1" /> PDF Adjuntado Correctamente</p>}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    <button
                        type="button"
                        onClick={handleAddDestination}
                        className="w-full mt-4 py-3 rounded-xl border-2 border-dashed border-blue-200 text-blue-600 font-bold hover:bg-blue-50 hover:border-blue-400 transition-all flex items-center justify-center"
                    >
                        <Plus className="h-5 w-5 mr-2" /> AGREGAR DESTINO
                    </button>

                  </div>

                  <div className="space-y-4 pt-4 border-t border-gray-100">
                    <div className="bg-slate-50 -mx-6 px-6 py-3 border-y border-gray-100">
                      <h4 className="text-sm font-black text-slate-800 uppercase tracking-wider flex items-center">
                        <DollarSign className="h-4 w-4 mr-2 text-green-600" /> GASTOS
                      </h4>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                            <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">GASTOS DEPOSITADOS</label>
                            <div className="relative">
                                <span className="absolute left-3 top-3 text-gray-500 font-bold">$</span>
                                <input type="number" className={`${inputStyle} pl-8`} placeholder="0.00" value={newTrip.gastosDepositados} onChange={e => setNewTrip({...newTrip, gastosDepositados: e.target.value})} />
                            </div>
                        </div>
                        <div>
                            <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">KM ESTIMADOS</label>
                            <div className="relative">
                                <input type="number" className={`${inputStyle} pr-12`} placeholder="0" value={newTrip.kmEstimados} onChange={e => setNewTrip({...newTrip, kmEstimados: e.target.value})} />
                                <span className="absolute right-3 top-3 text-gray-500 text-xs font-bold">kms</span>
                            </div>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
                        <div>
                            <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">COMBUSTIBLE ASIGNADO</label>
                            <div className="relative">
                                <input type="number" className={`${inputStyle} pr-12`} placeholder="0" value={newTrip.combustibleAsignado} onChange={e => setNewTrip({...newTrip, combustibleAsignado: e.target.value})} />
                                <span className="absolute right-3 top-3 text-gray-500 text-xs font-bold">litros</span>
                            </div>
                        </div>
                        <div>
                            <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">PRECIO POR LITRO</label>
                            <div className="relative">
                                <span className="absolute left-3 top-3 text-gray-500 font-bold">$</span>
                                <input type="number" className={`${inputStyle} pl-8`} placeholder="0.00" value={newTrip.precioPorLitro} onChange={e => setNewTrip({...newTrip, precioPorLitro: e.target.value})} />
                            </div>
                        </div>
                        <div>
                            <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">COSTO TOTAL</label>
                            <div className="relative">
                                <span className="absolute left-3 top-3 text-gray-500 font-bold">$</span>
                                <input type="number" disabled className={`${inputStyle} pl-8 bg-slate-100 cursor-not-allowed`} placeholder="0.00" value={(parseFloat(newTrip.combustibleAsignado || '0') * parseFloat(newTrip.precioPorLitro || '0')).toFixed(2)} />
                            </div>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
                        <div>
                            <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">CASETAS EN EFECTIVO</label>
                            <div className="relative">
                                <span className="absolute left-3 top-3 text-gray-500 font-bold">$</span>
                                <input type="number" step="0.01" className={`${inputStyle} pl-8`} placeholder="0.00" value={newTrip.gastoCasetasEfectivo} onChange={e => handleBreakdownExpenseChange('gastoCasetasEfectivo', e.target.value)} />
                            </div>
                        </div>
                        <div>
                            <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">ALIMENTOS</label>
                            <div className="relative">
                                <span className="absolute left-3 top-3 text-gray-500 font-bold">$</span>
                                <input type="number" step="0.01" className={`${inputStyle} pl-8`} placeholder="0.00" value={newTrip.gastoAlimentos} onChange={e => handleBreakdownExpenseChange('gastoAlimentos', e.target.value)} />
                            </div>
                        </div>
                        <div>
                            <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">MANIOBRAS</label>
                            <div className="relative">
                                <span className="absolute left-3 top-3 text-gray-500 font-bold">$</span>
                                <input type="number" step="0.01" className={`${inputStyle} pl-8`} placeholder="0.00" value={newTrip.gastoManiobras} onChange={e => handleBreakdownExpenseChange('gastoManiobras', e.target.value)} />
                            </div>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
                        <div>
                            <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">OTROS</label>
                            <div className="relative">
                                <span className="absolute left-3 top-3 text-gray-500 font-bold">$</span>
                                <input type="number" step="0.01" className={`${inputStyle} pl-8`} placeholder="0.00" value={newTrip.gastoOtros} onChange={e => handleBreakdownExpenseChange('gastoOtros', e.target.value)} />
                            </div>
                        </div>
                        <div>
                            <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">RENDIMIENTO ESPERADO (KM/L)</label>
                            <input type="number" step="0.1" className={inputStyle} placeholder="Ej. 4.5" value={newTrip.rendimientoEsperado} onChange={e => setNewTrip({...newTrip, rendimientoEsperado: e.target.value})} />
                        </div>
                        <div>
                            <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block">OBSERVACIONES</label>
                            <input type="text" className={inputStyle} placeholder="Notas para la base de datos..." value={newTrip.observaciones} onChange={e => setNewTrip({...newTrip, observaciones: e.target.value})} />
                        </div>
                    </div>
                  </div>

                  <div className="pt-5 border-t border-gray-100 grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                        <label className={labelStyle}>Asignación de Operador</label>
                        <select required className={inputStyle} value={newTrip.operator_id} onChange={e => {
                            setNewTrip({ ...newTrip, operator_id: e.target.value });
                        }}>
                            <option value="">Seleccionar Operador</option>
                            {operatorsList.filter(op => op.role !== 'ADMIN').map(op => (
                                <option key={op.id} value={op.id}>
                                    {op.name} {op.unit_number || op.plate ? `(Unidad: ${op.unit_number || op.plate})` : ''}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label className={labelStyle}>Asignación de Unidad</label>
                        <select required className={inputStyle} value={newTrip.plate} onChange={e => handleUnitSelection(e.target.value)}>
                            <option value="">Seleccionar Unidad</option>
                            {unitsList.map(u => (
                                <option key={u.id} value={u.plate}>
                                    ECO: {u.eco} | Placas: {u.plate}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label className={labelStyle}>Odómetro Anterior (Último Viaje)</label>
                        <input
                            type="text"
                            disabled
                            className={`${inputStyle} bg-slate-100 cursor-not-allowed text-slate-500 font-bold`}
                            placeholder="Se llenará al elegir unidad"
                            value={newTrip.odometerAnterior ? `${newTrip.odometerAnterior} KM` : ''}
                        />
                    </div>
                  </div>
                  <div className="flex gap-3 mt-2">
                    {editingTripId && (
                        <button type="button" onClick={handleCancelEditTrip} className="flex-1 bg-slate-100 text-slate-500 font-bold py-4 rounded-xl hover:bg-slate-200 transition-all">CANCELAR</button>
                    )}
                    <button type="submit" disabled={isSubmitting} className={`flex-1 text-white font-bold py-4 rounded-xl shadow-lg flex justify-center items-center transition-transform active:scale-[0.99] ${isSubmitting ? 'bg-gray-400 cursor-not-allowed' : 'bg-blue-600 hover:bg-blue-700 active:bg-blue-800'}`}>
                      {isSubmitting ? <Loader className="h-5 w-5 animate-spin mr-2" /> : <Save className="h-5 w-5 mr-2" />}
                      {isSubmitting ? 'PROCESANDO...' : editingTripId ? 'ACTUALIZAR VIAJE' : 'CREAR ORDEN Y NOTIFICAR'}
                    </button>
                  </div>
              </form>
          </div>
          );
      })()}

      {activeTab === 'HISTORY' && (
          <div className="space-y-6">
              <div className="bg-emerald-700 rounded-xl p-6 text-white shadow-lg flex flex-col md:flex-row justify-between items-start md:items-center gap-4 animate-in slide-in-from-top-4">
                  <div className="flex items-center space-x-3">
                    <div className="bg-emerald-600 p-3 rounded-full shadow-inner"><Archive className="h-8 w-8" /></div>
                    <div>
                      <h3 className="text-2xl font-black mb-1">Historial de Viajes</h3>
                      <p className="text-emerald-100 font-medium text-xs sm:text-sm">Consulta, auditoría y descarga consolidada de bitácoras archivadas por fecha o período.</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                      <button
                          type="button"
                          onClick={() => exportMasterDatabaseExcel(filteredHistoryTrips, operatorsList, unitsList, `${activeDateRange.label}${statusFilter !== 'ALL' ? `_${statusFilter}` : ''}`)}
                          className="flex items-center gap-1.5 px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs sm:text-sm font-black rounded-xl shadow transition active:scale-95"
                          title="Descargar Base de Datos Maestra Consolidada en Excel (34 columnas, 1 fila por viaje)"
                      >
                          <Database className="h-4 w-4 text-slate-900" />
                          <span>BD Maestra (Excel)</span>
                      </button>
                      <button
                          type="button"
                          onClick={() => exportMasterDatabasePDF(filteredHistoryTrips, operatorsList, unitsList, `${activeDateRange.label}${statusFilter !== 'ALL' ? `_${statusFilter}` : ''}`)}
                          className="flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-black rounded-xl shadow transition active:scale-95"
                          title="Descargar Base de Datos Maestra Consolidada en PDF formato sábana horizontal (34 columnas)"
                      >
                          <FileText className="h-4 w-4 text-white" />
                          <span>BD Maestra (PDF)</span>
                      </button>
                      <button
                          type="button"
                          onClick={() => exportHistoryExcel(filteredHistoryTrips, operatorsList, `${activeDateRange.label}${statusFilter !== 'ALL' ? `_${statusFilter}` : ''}`, unitsList)}
                          className="flex items-center gap-1.5 px-4 py-2 bg-white text-emerald-800 hover:bg-emerald-50 text-xs sm:text-sm font-black rounded-xl shadow transition active:scale-95"
                          title="Descargar Historial filtrado en Excel"
                      >
                          <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
                          <span>Descargar Excel</span>
                      </button>
                      <button
                          type="button"
                          onClick={() => exportHistoryPDF(filteredHistoryTrips, operatorsList, `${activeDateRange.label}${statusFilter !== 'ALL' ? `_${statusFilter}` : ''}`, unitsList)}
                          className="flex items-center gap-1.5 px-4 py-2 bg-emerald-950/80 hover:bg-emerald-950 text-white text-xs sm:text-sm font-black rounded-xl shadow transition border border-emerald-500/30 active:scale-95"
                          title="Descargar Historial filtrado en PDF"
                      >
                          <FileText className="h-4 w-4 text-emerald-300" />
                          <span>Descargar PDF</span>
                      </button>
                  </div>
              </div>

              {/* Selector de Rango de Fechas */}
              {renderDateFilterToolbar(`Filtro: ${activeDateRange.label}${statusFilter !== 'ALL' ? ` | Estatus: ${statusFilter}` : ''} (${filteredHistoryTrips.length} de ${trips.length} viajes)`)}

              {/* Filtro Rápido por Estatus */}
              {renderStatusFilterToolbar()}

              <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200">
                    <thead className="bg-gray-50">
                        <tr>
                            <th className="px-6 py-4 text-left text-xs font-black text-gray-500 uppercase tracking-wider">Fecha / Folio</th>
                            <th className="px-6 py-4 text-left text-xs font-black text-gray-500 uppercase tracking-wider">Cliente</th>
                            <th className="px-6 py-4 text-left text-xs font-black text-gray-500 uppercase tracking-wider">Ruta</th>
                            <th className="px-6 py-4 text-left text-xs font-black text-gray-500 uppercase tracking-wider">Unidad</th>
                            <th className="px-6 py-4 text-right text-xs font-black text-gray-500 uppercase tracking-wider">Descargas</th>
                        </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-gray-200">
                        {filteredHistoryTrips.length === 0 ? (
                             <tr><td colSpan={5} className="px-6 py-10 text-center text-gray-400 font-bold">No hay registros en el historial para la fecha o período seleccionado</td></tr>
                        ) : (
                            [...filteredHistoryTrips].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).map(trip => (
                                <tr key={trip.id} className="hover:bg-slate-50">
                                    <td className="px-6 py-4 whitespace-nowrap">
                                        <div className="text-sm font-bold text-gray-900">{trip.date}</div>
                                        <div className="text-xs text-gray-500 font-medium">{trip.code}</div>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap">
                                        <div className="text-sm font-bold text-gray-900">{trip.client}</div>
                                        <div className="text-xs text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded-full inline-block mt-1">{trip.project}</div>
                                    </td>
                                    <td className="px-6 py-4">
                                        <div className="text-xs font-medium text-gray-500 flex items-center"><MapPin className="h-3 w-3 mr-1 text-red-400"/> {trip.origin}</div>
                                        <div className="h-4 border-l border-dashed border-gray-300 ml-1.5 my-0.5"></div>
                                        <div className="text-xs font-medium text-gray-900 flex items-center"><MapPin className="h-3 w-3 mr-1 text-blue-600"/> {trip.destination}</div>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap">
                                        <div className="flex items-center">
                                            <div className="h-8 w-8 bg-slate-100 rounded-full flex items-center justify-center mr-3">
                                                <Truck className="h-4 w-4 text-slate-600" />
                                            </div>
                                            <div>
                                                <div className="text-sm font-bold text-slate-700">{unitsList.find(u => u.plate === trip.plate)?.eco || trip.plate}</div>
                                                <div className="text-xs text-blue-600 font-bold">{resolveTripOperatorName(trip)}</div>
                                            </div>
                                        </div>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-right">
                                        <div className="flex items-center justify-end space-x-2">
                                            <button 
                                                onClick={(e) => { e.stopPropagation(); handleEditTrip(trip); }}
                                                className="p-2 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100 transition-colors"
                                                title="Editar Viaje"
                                            >
                                                <Pencil className="h-4 w-4" />
                                            </button>
                                            <button 
                                                onClick={(e) => handleDeleteClick(e, trip.id)}
                                                className="p-2 bg-red-50 text-red-600 hover:bg-red-100 rounded-lg transition-colors"
                                                title="Eliminar Viaje de la Base de Datos"
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </button>
                                            <button 
                                                onClick={(e) => { e.stopPropagation(); exportTripAssignmentPDF(trip, operatorsList, unitsList); }}
                                                className="inline-flex items-center px-3 py-2 border border-transparent shadow-sm text-xs font-bold rounded-lg text-white bg-cyan-700 hover:bg-cyan-800 focus:outline-none active:scale-95 transition-all"
                                                title="Descargar formato Asignación de Viaje (PDF)"
                                            >
                                                <FileText className="h-4 w-4 mr-1.5" />
                                                Asignación (PDF)
                                            </button>
                                            <button 
                                                onClick={() => generateOrderPDF(trip)}
                                                disabled={isGeneratingPdf}
                                                className="inline-flex items-center px-4 py-2 border border-transparent shadow-sm text-xs font-bold rounded-lg text-white bg-blue-600 hover:bg-blue-700 focus:outline-none active:scale-95 transition-all"
                                            >
                                                {isGeneratingPdf ? <Loader className="h-4 w-4 animate-spin mr-2" /> : <FileJson className="h-4 w-4 mr-2" />}
                                                Orden de Servicio (PDF)
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
              </div>
          </div>
      )}

      {activeTab === 'MONITOR' && (
          <>
            {/* Banner inmediato tras registrar o actualizar un viaje para descargar su PDF de Asignación */}
            {lastCreatedTrip && (
              <div className="mb-4 bg-emerald-50 border-2 border-emerald-300 rounded-xl p-4 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-in fade-in slide-in-from-top-2 duration-200">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-emerald-600 text-white rounded-lg shrink-0">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-black text-emerald-900">
                      Viaje {lastCreatedTrip.code} guardado correctamente
                    </p>
                    <p className="text-xs text-emerald-800">
                      Cliente: <span className="font-bold">{lastCreatedTrip.client}</span> · Operador: <span className="font-bold">{resolveTripOperatorName(lastCreatedTrip)}</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                  <button
                    type="button"
                    onClick={() => exportTripAssignmentPDF(lastCreatedTrip, operatorsList, unitsList)}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-cyan-800 hover:bg-cyan-900 text-white text-xs font-black rounded-lg shadow transition active:scale-95"
                  >
                    <Download className="h-4 w-4" />
                    <span>Descargar PDF Asignación</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLastCreatedTrip(null)}
                    className="p-2 text-emerald-700 hover:bg-emerald-100 rounded-lg transition"
                    title="Cerrar aviso"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Barra de Filtro por Fechas */}
            {renderDateFilterToolbar(`Filtro: ${activeDateRange.label}${statusFilter !== 'ALL' ? ` | Estatus: ${statusFilter}` : ''} (${filteredTrips.length} de ${trips.length} bitácoras)`)}

            <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-200 mb-4 flex flex-col md:flex-row gap-4 items-center justify-between">
                <div className="relative flex-grow w-full">
                    <Search className="absolute left-3 top-3 h-5 w-5 text-gray-500" />
                    <input 
                        type="text" 
                        placeholder="Buscar por Operario, ECO, Cliente..." 
                        value={filterText} 
                        onChange={(e) => setFilterText(e.target.value)} 
                        className="w-full pl-10 pr-4 py-2 bg-gray-100 text-gray-900 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:bg-white outline-none placeholder-gray-500 font-medium" 
                    />
                </div>
                <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end">
                    <button 
                        type="button"
                        onClick={() => exportMasterDatabaseExcel(filteredTrips, operatorsList, unitsList, `${activeDateRange.label}${statusFilter !== 'ALL' ? `_${statusFilter}` : ''}`)} 
                        className="flex items-center gap-1.5 px-3.5 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black rounded-lg shadow-sm transition active:scale-95"
                        title="Descargar Base de Datos Maestra en Excel (34 columnas, 1 fila por viaje)"
                    >
                        <Database className="h-4 w-4" />
                        <span>BD Maestra Excel</span>
                    </button>
                    <button 
                        type="button"
                        onClick={() => exportMasterDatabasePDF(filteredTrips, operatorsList, unitsList, `${activeDateRange.label}${statusFilter !== 'ALL' ? `_${statusFilter}` : ''}`)} 
                        className="flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black rounded-lg shadow-sm transition active:scale-95"
                        title="Descargar Base de Datos Maestra en PDF formato sábana horizontal (34 columnas)"
                    >
                        <FileText className="h-4 w-4" />
                        <span>BD Maestra PDF</span>
                    </button>
                    <button 
                        type="button"
                        onClick={() => exportBitacorasExcel(filteredTrips, operatorsList, `${activeDateRange.label}${statusFilter !== 'ALL' ? `_${statusFilter}` : ''}`, unitsList)} 
                        className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-sm transition active:scale-95"
                        title="Descargar Bitácoras filtradas en Excel"
                    >
                        <FileSpreadsheet className="h-4 w-4" />
                        <span>Excel</span>
                    </button>
                    <button 
                        type="button"
                        onClick={() => exportBitacorasPDF(filteredTrips, operatorsList, `${activeDateRange.label}${statusFilter !== 'ALL' ? `_${statusFilter}` : ''}`, unitsList)} 
                        className="flex items-center gap-1.5 px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg shadow-sm transition active:scale-95"
                        title="Descargar Bitácoras filtradas en PDF"
                    >
                        <FileText className="h-4 w-4" />
                        <span>PDF</span>
                    </button>
                    <button onClick={() => setAudioEnabled(!audioEnabled)} className={`text-xs font-bold px-3 py-2 rounded-lg border ${audioEnabled ? 'bg-green-100 text-green-700 border-green-200' : 'bg-gray-100 text-gray-500 border-gray-200'}`}>Audio: {audioEnabled ? 'ON' : 'OFF'}</button>
                </div>
            </div>

            {/* Barra de Filtro por Estatus */}
            {renderStatusFilterToolbar()}

            <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200">
                    <thead className="bg-gray-50"><tr><th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Unidad</th><th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Estatus</th><th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Cliente / Destino</th><th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Evidencia</th><th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Acciones</th></tr></thead>
                    <tbody className="bg-white divide-y divide-gray-200">
                      {filteredTrips.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-6 py-12 text-center text-slate-400 font-medium">
                            <Truck className="h-10 w-10 mx-auto text-slate-300 mb-2" />
                            <p className="font-bold text-slate-600">No se encontraron bitácoras con el estatus "{statusFilter}" o los filtros aplicados</p>
                            {statusFilter !== 'ALL' && (
                              <button 
                                onClick={() => setStatusFilter('ALL')} 
                                className="mt-2 text-xs font-bold text-blue-600 hover:text-blue-800 underline"
                              >
                                Ver todas las bitácoras
                              </button>
                            )}
                          </td>
                        </tr>
                      ) : (
                        filteredTrips.map((trip) => {
                        const rowColorClass = trip.status === TripStatus.COMPLETED 
                            ? 'bg-white hover:bg-slate-50' 
                            : trip.status === TripStatus.PENDING_ACCEPTANCE 
                                ? 'bg-yellow-200 hover:bg-yellow-300' 
                                : 'bg-blue-300 hover:bg-blue-400';
                        
                        const unitEco = unitsList.find(u => u.plate === trip.plate)?.eco || trip.plate;

                        return (
                        <tr key={trip.id} className={`${rowColorClass} transition-colors cursor-pointer`} onClick={() => setSelectedTripForMonitor(trip)}>
                          <td className="px-6 py-4 whitespace-nowrap"><div className="flex items-center"><div className="flex-shrink-0 h-10 w-10 bg-white/50 rounded-full flex items-center justify-center"><Truck className="h-6 w-6 text-slate-700" /></div><div className="ml-4"><div className="text-sm font-bold text-gray-900">{unitEco}</div><div className="text-xs text-blue-900 font-bold">{resolveTripOperatorName(trip)}</div><div className="text-xs text-gray-700">{trip.code}</div></div></div></td>
                          <td className="px-6 py-4 whitespace-nowrap">
                            <span className={`px-2.5 py-1 inline-flex text-xs leading-5 font-bold rounded-full border ${
                              trip.status === TripStatus.COMPLETED ? 'bg-slate-100 text-slate-800 border-slate-300' :
                              (trip.hasIncident || trip.status === TripStatus.INCIDENT) ? 'bg-red-100 text-red-800 border-red-300 animate-pulse' : 
                              trip.status === TripStatus.PENDING_ACCEPTANCE ? 'bg-amber-100 text-amber-900 border-amber-300 font-black' : 
                              trip.status === TripStatus.DELIVERING ? 'bg-purple-100 text-purple-900 border-purple-300 font-bold' :
                              trip.status === TripStatus.RETURNING_EMPTY ? 'bg-orange-100 text-orange-900 border-orange-300 font-bold' :
                              trip.status === TripStatus.REVIEWED ? 'bg-emerald-100 text-emerald-900 border-emerald-300 font-black' :
                              'bg-blue-100 text-blue-900 border-blue-300'}`}>
                                {trip.status}
                            </span>
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap"><div className="text-sm text-gray-900 font-medium">{trip.client}</div><div className="text-xs text-gray-500 max-w-[150px] truncate">{trip.destination}</div></td>
                          <td className="px-6 py-4 whitespace-nowrap">
                            {trip.evidenceStatus === 'PENDING' ? (
                                <button 
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedTripForMonitor(trip);
                                    }}
                                    className="flex items-center text-xs font-bold text-yellow-600 bg-yellow-50 px-2 py-1 rounded-full animate-pulse border border-yellow-200 hover:bg-yellow-100 hover:shadow-sm transition-all"
                                >
                                    <Camera className="h-3 w-3 mr-1" /> REVISIÓN
                                </button>
                            ) : trip.evidenceStatus === 'REJECTED' ? (
                                <span className="flex items-center text-xs font-bold text-red-600 bg-red-50 px-2 py-1 rounded-full border border-red-200"><X className="h-3 w-3 mr-1" /> RECHAZADO</span>
                            ) : (<span className="text-xs text-gray-400">---</span>)}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                            <div className="flex items-center justify-end space-x-2">
                              <button 
                                onClick={(e) => { e.stopPropagation(); exportTripAssignmentPDF(trip, operatorsList, unitsList); }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-cyan-700 hover:bg-cyan-800 text-white text-xs font-bold rounded-lg shadow-sm transition-colors"
                                title="Descargar formato Asignación de Viaje (PDF)"
                              >
                                <FileText className="h-3.5 w-3.5" />
                                <span>PDF</span>
                              </button>
                              <button 
                                onClick={(e) => { e.stopPropagation(); handleEditTrip(trip); }}
                                className="text-blue-500 hover:text-blue-700 hover:bg-blue-50 p-2 rounded-lg transition-colors"
                                title="Editar Viaje"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button 
                                onClick={(e) => handleDeleteClick(e, trip.id)}
                                className="text-red-500 hover:text-red-700 hover:bg-red-50 p-2 rounded-lg transition-colors"
                                title="Eliminar Viaje"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                              <button onClick={(e) => { e.stopPropagation(); setSelectedTripForMonitor(trip); }} className="text-blue-600 hover:text-blue-900 flex items-center"><Eye className="h-4 w-4 mr-1" /> Monitor</button>
                            </div>
                          </td>
                        </tr>
                      );
                      })
                    )}
                    </tbody>
                </table>
            </div>
          </>
      )}

      {activeTab === 'DATABASE' && (
          <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
              {/* Tarjeta Principal de Supabase */}
              <div className="bg-white rounded-2xl shadow-lg border border-slate-200 overflow-hidden">
                  <div className="bg-gradient-to-r from-cyan-800 via-teal-800 to-slate-900 p-6 text-white flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                      <div>
                          <div className="flex items-center space-x-3 mb-2">
                              <div className="p-2.5 bg-white/10 rounded-xl backdrop-blur-sm border border-white/20">
                                  <Database className="h-7 w-7 text-cyan-300" />
                              </div>
                              <div>
                                  <h2 className="text-2xl font-black tracking-tight">Base de Datos</h2>
                                  <p className="text-cyan-100 text-sm">Panel de exportación consolidada y administración de Supabase (Acceso exclusivo Administrador)</p>
                              </div>
                          </div>
                      </div>
                      <a 
                          href="https://supabase.com" 
                          target="_blank" 
                          rel="noopener noreferrer"
                          className="flex items-center space-x-2 px-5 py-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl shadow-lg hover:shadow-emerald-500/25 transition-all transform hover:-translate-y-0.5 active:translate-y-0 whitespace-nowrap"
                      >
                          <span>Entrar a Supabase</span>
                          <ExternalLink className="h-4 w-4" />
                      </a>
                  </div>
                  <div className="p-6 sm:p-8 space-y-6">
                      {/* EXPORTACIÓN MAESTRA DE BASE DE DATOS (34 COLUMNAS — 1 FILA POR VIAJE) */}
                      <div className="bg-gradient-to-br from-emerald-50 via-teal-50 to-slate-50 border-2 border-emerald-300 rounded-2xl p-5 sm:p-6 shadow-sm space-y-4">
                          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                              <div className="flex items-start gap-3">
                                  <div className="p-3 bg-emerald-600 text-white rounded-xl shadow-md shrink-0">
                                      <FileSpreadsheet className="h-6 w-6" />
                                  </div>
                                  <div>
                                      <h3 className="text-lg font-black text-slate-900 tracking-tight">
                                          Exportar Base de Datos Maestra (Formato Consolidado — 34 Columnas)
                                      </h3>
                                      <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                                          Filtra y descarga por Día, Semana, Mes, Operador, Unidad (ECO), Cliente, Proyecto o Estatus. 1 fila por viaje con los 12 rubros de gastos, odómetros, diesel y rendimiento.
                                      </p>
                                  </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                                  <button
                                      type="button"
                                      onClick={() => exportMasterDatabaseExcel(
                                        filteredDatabaseTrips,
                                        operatorsList,
                                        unitsList,
                                        dbExportLabel
                                      )}
                                      className="flex items-center justify-center gap-2 px-4 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl shadow-lg hover:shadow-emerald-600/25 transition-all active:scale-95 whitespace-nowrap text-xs sm:text-sm"
                                  >
                                      <FileSpreadsheet className="h-4 w-4" />
                                      <span>Descargar Excel (BD Maestra)</span>
                                  </button>
                                  <button
                                      type="button"
                                      onClick={() => exportMasterDatabasePDF(
                                        filteredDatabaseTrips,
                                        operatorsList,
                                        unitsList,
                                        dbExportLabel
                                      )}
                                      className="flex items-center justify-center gap-2 px-4 py-3 bg-rose-600 hover:bg-rose-700 text-white font-black rounded-xl shadow-lg hover:shadow-rose-600/25 transition-all active:scale-95 whitespace-nowrap text-xs sm:text-sm"
                                  >
                                      <FileText className="h-4 w-4" />
                                      <span>Descargar PDF (Sábana)</span>
                                  </button>
                              </div>
                          </div>

                          {/* SELECTOR DE PERÍODO DEDICADO: TODOS / POR DÍA / POR SEMANA / POR MES / RANGO */}
                          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-black text-slate-600 uppercase tracking-wider text-[11px] mr-1 flex items-center gap-1">
                                          <Calendar className="w-3.5 h-3.5 text-emerald-600" /> Exportar por:
                                      </span>
                                      {([
                                        { id: 'ALL', label: 'Todos' },
                                        { id: 'DAY', label: 'Por Día' },
                                        { id: 'WEEK', label: 'Por Semana' },
                                        { id: 'MONTH', label: 'Por Mes' },
                                        { id: 'CUSTOM', label: 'Rango Personalizado' }
                                      ] as const).map(opt => (
                                          <button
                                              key={opt.id}
                                              type="button"
                                              onClick={() => setDbPeriodMode(opt.id)}
                                              className={`px-3 py-1.5 rounded-lg font-black transition-all text-xs ${
                                                  dbPeriodMode === opt.id
                                                      ? 'bg-emerald-600 text-white shadow-sm'
                                                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                              }`}
                                          >
                                              {opt.label}
                                          </button>
                                      ))}
                                  </div>
                                  <div className="flex items-center gap-2">
                                      <span className="text-[11px] font-black bg-emerald-50 text-emerald-800 border border-emerald-200 px-2.5 py-1 rounded-lg">
                                          {filteredDatabaseTrips.length} de {trips.length} viajes listos
                                      </span>
                                      {dbHasActiveFilters && (
                                          <button
                                              type="button"
                                              onClick={resetAllDatabaseFilters}
                                              className="text-xs font-bold text-rose-600 hover:text-rose-800 underline px-1.5 py-1 whitespace-nowrap"
                                          >
                                              Limpiar todos
                                          </button>
                                      )}
                                  </div>
                              </div>

                              {/* Controles específicos según el período elegido */}
                              {dbPeriodMode === 'DAY' && (
                                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
                                      <span className="font-bold text-slate-500">Elige el día:</span>
                                      <input
                                          type="date"
                                          value={dbDayDate}
                                          onChange={e => setDbDayDate(e.target.value)}
                                          className="bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                                      />
                                      <button
                                          type="button"
                                          onClick={() => setDbDayDate(getLocalYMD(new Date()))}
                                          className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition"
                                      >
                                          Hoy
                                      </button>
                                      <button
                                          type="button"
                                          onClick={() => {
                                              const y = new Date();
                                              y.setDate(y.getDate() - 1);
                                              setDbDayDate(getLocalYMD(y));
                                          }}
                                          className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition"
                                      >
                                          Ayer
                                      </button>
                                  </div>
                              )}

                              {dbPeriodMode === 'WEEK' && (
                                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
                                      <span className="font-bold text-slate-500">Cualquier día de la semana deseada:</span>
                                      <input
                                          type="date"
                                          value={dbWeekAnchorDate}
                                          onChange={e => setDbWeekAnchorDate(e.target.value)}
                                          className="bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                                      />
                                      <button
                                          type="button"
                                          onClick={() => setDbWeekAnchorDate(getLocalYMD(new Date()))}
                                          className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition"
                                      >
                                          Esta Semana
                                      </button>
                                      <button
                                          type="button"
                                          onClick={() => {
                                              const prev = new Date();
                                              prev.setDate(prev.getDate() - 7);
                                              setDbWeekAnchorDate(getLocalYMD(prev));
                                          }}
                                          className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition"
                                      >
                                          Semana Pasada
                                      </button>
                                      <span className="px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200 rounded-lg font-bold">
                                          Lunes {dbDateRange.start} al Domingo {dbDateRange.end}
                                      </span>
                                  </div>
                              )}

                              {dbPeriodMode === 'MONTH' && (
                                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
                                      <span className="font-bold text-slate-500">Elige Mes y Año:</span>
                                      <select
                                          value={dbMonthNum}
                                          onChange={e => setDbMonthNum(Number(e.target.value))}
                                          className="bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
                                      >
                                          {DB_MONTH_NAMES.map((mName, idx) => (
                                              <option key={mName} value={idx + 1}>{mName}</option>
                                          ))}
                                      </select>
                                      <select
                                          value={dbMonthYear}
                                          onChange={e => setDbMonthYear(Number(e.target.value))}
                                          className="bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
                                      >
                                          {dbAvailableYears.map(yr => (
                                              <option key={yr} value={yr}>{yr}</option>
                                          ))}
                                      </select>
                                      <button
                                          type="button"
                                          onClick={() => {
                                              const now = new Date();
                                              setDbMonthNum(now.getMonth() + 1);
                                              setDbMonthYear(now.getFullYear());
                                          }}
                                          className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition"
                                      >
                                          Este Mes
                                      </button>
                                      <button
                                          type="button"
                                          onClick={() => {
                                              const d = new Date();
                                              d.setMonth(d.getMonth() - 1);
                                              setDbMonthNum(d.getMonth() + 1);
                                              setDbMonthYear(d.getFullYear());
                                          }}
                                          className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition"
                                      >
                                          Mes Pasado
                                      </button>
                                      <span className="px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200 rounded-lg font-bold">
                                          {dbDateRange.start} al {dbDateRange.end}
                                      </span>
                                  </div>
                              )}

                              {dbPeriodMode === 'CUSTOM' && (
                                  <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 text-xs">
                                      <div className="flex items-center gap-1.5">
                                          <span className="font-bold text-slate-500">Desde:</span>
                                          <input
                                              type="date"
                                              value={dbCustomStart}
                                              onChange={e => setDbCustomStart(e.target.value)}
                                              className="bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                                          />
                                      </div>
                                      <div className="flex items-center gap-1.5">
                                          <span className="font-bold text-slate-500">Hasta:</span>
                                          <input
                                              type="date"
                                              value={dbCustomEnd}
                                              onChange={e => setDbCustomEnd(e.target.value)}
                                              className="bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                                          />
                                      </div>
                                  </div>
                              )}
                          </div>

                          {/* Filtro Rápido por Estatus */}
                          {renderStatusFilterToolbar()}

                          {/* FILTROS COMBINABLES POR OPERADOR, UNIDAD (ECO), CLIENTE, PROYECTO Y BÚSQUEDA */}
                          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm space-y-3">
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                  {/* Operador */}
                                  <div className="flex flex-col gap-1">
                                      <label className="text-[10px] font-black uppercase text-slate-500 flex items-center gap-1">
                                          <User className="h-3 w-3 text-emerald-600" /> Operador
                                      </label>
                                      <select
                                          value={dbOperatorFilter}
                                          onChange={e => setDbOperatorFilter(e.target.value)}
                                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500"
                                      >
                                          <option value="ALL">Todos los Operadores ({dbUniqueOperators.length})</option>
                                          {dbUniqueOperators.map(op => (
                                              <option key={op} value={op}>{op}</option>
                                          ))}
                                      </select>
                                  </div>

                                  {/* Unidad / ECO */}
                                  <div className="flex flex-col gap-1">
                                      <label className="text-[10px] font-black uppercase text-slate-500 flex items-center gap-1">
                                          <Truck className="h-3 w-3 text-emerald-600" /> Unidad / ECO
                                      </label>
                                      <select
                                          value={dbUnitFilter}
                                          onChange={e => setDbUnitFilter(e.target.value)}
                                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500"
                                      >
                                          <option value="ALL">Todas las Unidades ({dbUniqueUnits.length})</option>
                                          {dbUniqueUnits.map(u => (
                                              <option key={u.plate} value={u.plate}>{u.label}</option>
                                          ))}
                                      </select>
                                  </div>

                                  {/* Cliente */}
                                  <div className="flex flex-col gap-1">
                                      <label className="text-[10px] font-black uppercase text-slate-500 flex items-center gap-1">
                                          <Building2 className="h-3 w-3 text-emerald-600" /> Cliente
                                      </label>
                                      <select
                                          value={dbClientFilter}
                                          onChange={e => setDbClientFilter(e.target.value)}
                                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500"
                                      >
                                          <option value="ALL">Todos los Clientes ({dbUniqueClients.length})</option>
                                          {dbUniqueClients.map(client => (
                                              <option key={client} value={client}>{client}</option>
                                          ))}
                                      </select>
                                  </div>

                                  {/* Proyecto */}
                                  <div className="flex flex-col gap-1">
                                      <label className="text-[10px] font-black uppercase text-slate-500 flex items-center gap-1">
                                          <Briefcase className="h-3 w-3 text-emerald-600" /> Proyecto
                                      </label>
                                      <select
                                          value={dbProjectFilter}
                                          onChange={e => setDbProjectFilter(e.target.value)}
                                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500"
                                      >
                                          <option value="ALL">Todos los Proyectos ({dbUniqueProjects.length})</option>
                                          {dbUniqueProjects.map(proj => (
                                              <option key={proj} value={proj}>{proj}</option>
                                          ))}
                                      </select>
                                  </div>
                              </div>

                              {/* Buscador libre adicional */}
                              <div className="relative">
                                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                                  <input
                                      type="text"
                                      value={dbSearch}
                                      onChange={e => setDbSearch(e.target.value)}
                                      placeholder="Búsqueda libre por Folio Cliente, No. Viaje, Lugar de Carga, Destino u Observaciones..."
                                      className="w-full pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
                                  />
                                  {dbSearch && (
                                      <button
                                          type="button"
                                          onClick={() => setDbSearch('')}
                                          className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700"
                                          title="Limpiar búsqueda"
                                      >
                                          <X className="h-4 w-4" />
                                      </button>
                                  )}
                              </div>
                          </div>

                          {/* Vista Previa de las 34 Columnas exactas antes de exportar */}
                          <div className="bg-white rounded-xl border border-slate-300 shadow-sm overflow-hidden">
                              <div className="px-4 py-2.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider">
                                      <Eye className="h-4 w-4 text-emerald-400" />
                                      <span>Vista Previa de Base de Datos ({filteredDatabaseTrips.length} viajes · 34 columnas)</span>
                                  </div>
                                  <span className="text-[11px] text-slate-300">
                                      Desliza horizontalmente para verificar gastos, odómetros y rendimientos antes de exportar
                                  </span>
                              </div>
                              <div className="overflow-x-auto max-h-[420px]">
                                  <table className="min-w-max border-collapse text-[11px]">
                                      <thead className="sticky top-0 z-10 bg-slate-100 shadow-sm">
                                          <tr>
                                              {MASTER_DB_COLUMNS.map(col => {
                                                  const isBlue = MASTER_DB_BLUE_HEADERS.has(col);
                                                  const isRed = MASTER_DB_RED_HEADERS.has(col);
                                                  return (
                                                      <th
                                                          key={col}
                                                          className={`px-2.5 py-2 border border-slate-300 text-center font-black whitespace-nowrap uppercase tracking-tight ${
                                                              isBlue ? 'text-[#0070C0]' : isRed ? 'text-[#C00000]' : 'text-slate-900'
                                                          }`}
                                                      >
                                                          {col}
                                                      </th>
                                                  );
                                              })}
                                          </tr>
                                      </thead>
                                      <tbody>
                                          {!masterDbPreview || masterDbPreview.masterRows.length === 0 ? (
                                              <tr>
                                                  <td colSpan={MASTER_DB_COLUMNS.length} className="px-6 py-10 text-center text-slate-400 font-bold">
                                                      No hay viajes que coincidan con los filtros seleccionados.
                                                  </td>
                                              </tr>
                                          ) : (
                                              <>
                                                  {masterDbPreview.masterRows.map((rowObj, rowIdx) => (
                                                      <tr
                                                          key={rowObj.tripId || rowIdx}
                                                          className={rowIdx % 2 === 0 ? 'bg-white hover:bg-emerald-50/40' : 'bg-slate-50/70 hover:bg-emerald-50/40'}
                                                      >
                                                          {MASTER_DB_COLUMNS.map(col => {
                                                              const val = rowObj.values[col];
                                                              const isCurr = MASTER_DB_CURRENCY_COLS.has(col);
                                                              return (
                                                                  <td
                                                                      key={col}
                                                                      className={`px-2.5 py-1.5 border border-slate-200 whitespace-nowrap ${
                                                                          isCurr ? 'text-right font-mono text-slate-800' : 'text-left text-slate-700'
                                                                      } ${col === 'NO.' ? 'font-bold text-slate-900 text-center' : ''}`}
                                                                  >
                                                                      {isCurr ? formatAccountingMXN(val) : (val !== '' && val !== null && val !== undefined ? String(val) : '')}
                                                                  </td>
                                                              );
                                                          })}
                                                      </tr>
                                                  ))}
                                                  {/* Fila de TOTALES en Vista Previa */}
                                                  <tr className="bg-slate-200 font-black text-slate-900 sticky bottom-0">
                                                      {MASTER_DB_COLUMNS.map(col => {
                                                          if (col === 'PLACAS UNIDAD') {
                                                              return <td key={col} className="px-2.5 py-2 border border-slate-400 text-center uppercase">TOTALES</td>;
                                                          }
                                                          if (MASTER_DB_CURRENCY_COLS.has(col)) {
                                                              return (
                                                                  <td key={col} className="px-2.5 py-2 border border-slate-400 text-right font-mono whitespace-nowrap">
                                                                      {formatAccountingMXN(masterDbPreview.columnSums[col] || 0)}
                                                                  </td>
                                                              );
                                                          }
                                                          if (col === 'KMS RECORRIDOS') {
                                                              const v = masterDbPreview.columnSums['KMS RECORRIDOS'] || 0;
                                                              return (
                                                                  <td key={col} className="px-2.5 py-2 border border-slate-400 text-center font-mono whitespace-nowrap">
                                                                      {v > 0 ? v.toLocaleString('es-MX', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : ''}
                                                                  </td>
                                                              );
                                                          }
                                                          if (col === 'DIESEL REAL CONSUMIDO') {
                                                              const v = masterDbPreview.columnSums['DIESEL REAL CONSUMIDO'] || 0;
                                                              return (
                                                                  <td key={col} className="px-2.5 py-2 border border-slate-400 text-center font-mono whitespace-nowrap">
                                                                      {v > 0 ? v.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''}
                                                                  </td>
                                                              );
                                                          }
                                                          return <td key={col} className="px-2.5 py-2 border border-slate-400" />;
                                                      })}
                                                  </tr>
                                              </>
                                          )}
                                      </tbody>
                                  </table>
                              </div>
                          </div>
                      </div>

                      <div className="bg-cyan-50 border border-cyan-200 rounded-xl p-4 flex items-start space-x-3">
                          <CheckCircle2 className="h-5 w-5 text-cyan-700 shrink-0 mt-0.5" />
                          <div className="text-sm text-cyan-950 leading-relaxed">
                              <p className="font-bold mb-1">Acceso Directo al Dashboard de Supabase</p>
                              <p>Utiliza estas credenciales oficiales para iniciar sesión en Supabase y gestionar la base de datos de TLS (viajes, operadores, unidades, notificaciones y almacenamiento de evidencias).</p>
                          </div>
                      </div>

                      {/* Credenciales */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                          {/* Correo / Usuario */}
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors">
                              <div className="flex items-center justify-between mb-2">
                                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                                      <User className="h-4 w-4 text-slate-400" /> Usuario / Correo
                                  </label>
                                  {copiedDbText === 'user' && (
                                      <span className="text-xs font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 animate-in fade-in">
                                          ¡Copiado!
                                      </span>
                                  )}
                              </div>
                              <div className="flex items-center gap-2">
                                  <input 
                                      type="text" 
                                      readOnly 
                                      value="tbs@appdesignmex.com" 
                                      className="w-full font-mono text-sm font-semibold bg-white border border-slate-300 rounded-lg px-3 py-2.5 text-slate-900 select-all outline-none" 
                                  />
                                  <button 
                                      type="button"
                                      onClick={() => handleCopyDb('tbs@appdesignmex.com', 'user')}
                                      className="p-2.5 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg text-slate-700 hover:text-slate-950 transition-colors shrink-0 shadow-sm"
                                      title="Copiar correo"
                                  >
                                      <Copy className="h-4 w-4" />
                                  </button>
                              </div>
                          </div>

                          {/* Clave / Contraseña */}
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors">
                              <div className="flex items-center justify-between mb-2">
                                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                                      <Lock className="h-4 w-4 text-slate-400" /> Clave / Contraseña
                                  </label>
                                  {copiedDbText === 'pass' && (
                                      <span className="text-xs font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 animate-in fade-in">
                                          ¡Copiado!
                                      </span>
                                  )}
                              </div>
                              <div className="flex items-center gap-2">
                                  <div className="relative w-full">
                                      <input 
                                          type={showDbPassword ? "text" : "password"} 
                                          readOnly 
                                          value="Chevropar#1970" 
                                          className="w-full font-mono text-sm font-semibold bg-white border border-slate-300 rounded-lg px-3 py-2.5 text-slate-900 select-all outline-none pr-10" 
                                      />
                                      <button 
                                          type="button"
                                          onClick={() => setShowDbPassword(!showDbPassword)}
                                          className="absolute right-2 top-2.5 text-slate-400 hover:text-slate-600 p-1 rounded"
                                          title={showDbPassword ? "Ocultar clave" : "Mostrar clave"}
                                      >
                                          {showDbPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                      </button>
                                  </div>
                                  <button 
                                      type="button"
                                      onClick={() => handleCopyDb('Chevropar#1970', 'pass')}
                                      className="p-2.5 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg text-slate-700 hover:text-slate-950 transition-colors shrink-0 shadow-sm"
                                      title="Copiar clave"
                                  >
                                      <Copy className="h-4 w-4" />
                                  </button>
                              </div>
                          </div>
                      </div>

                      {/* Enlace oficial de Supabase */}
                      <div className="bg-slate-900 rounded-xl p-6 text-white flex flex-col md:flex-row items-center justify-between gap-4">
                          <div className="space-y-1 text-center md:text-left">
                              <p className="font-bold text-base flex items-center justify-center md:justify-start gap-2">
                                  <Link className="h-4 w-4 text-emerald-400" /> Link de Supabase
                              </p>
                              <a 
                                  href="https://supabase.com" 
                                  target="_blank" 
                                  rel="noopener noreferrer" 
                                  className="text-emerald-400 hover:text-emerald-300 font-mono text-sm underline inline-flex items-center gap-1"
                              >
                                  https://supabase.com <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                          </div>
                          <div className="flex gap-2 w-full md:w-auto justify-center">
                              <button 
                                  type="button"
                                  onClick={() => handleCopyDb('https://supabase.com', 'url')}
                                  className="px-4 py-2.5 bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl text-sm font-bold transition flex items-center gap-2"
                              >
                                  <Copy className="h-4 w-4" />
                                  <span>{copiedDbText === 'url' ? '¡Link Copiado!' : 'Copiar Link'}</span>
                              </button>
                              <a 
                                  href="https://supabase.com" 
                                  target="_blank" 
                                  rel="noopener noreferrer" 
                                  className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-xl text-sm font-black transition flex items-center gap-2 shadow-lg"
                              >
                                  <span>Ir al Dashboard</span>
                                  <ExternalLink className="h-4 w-4" />
                              </a>
                          </div>
                      </div>

                      {/* Instrucciones sencillas para actualizar a plan de pago */}
                      <div className="bg-gradient-to-br from-amber-50 via-orange-50 to-amber-100/60 border-2 border-amber-300/80 rounded-2xl p-6 sm:p-7 shadow-sm">
                          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-5 border-b border-amber-200">
                              <div className="flex items-center gap-3">
                                  <div className="p-3 bg-amber-500 text-white rounded-xl shadow-md">
                                      <CreditCard className="h-6 w-6" />
                                  </div>
                                  <div>
                                      <h3 className="text-lg font-black text-slate-900 tracking-tight">
                                          ¿Cómo pagar y activar el Plan Básico de Supabase?
                                      </h3>
                                      <p className="text-xs sm:text-sm text-slate-600">
                                          Guía de 4 pasos rápidos para cambiar de plan gratuito a <span className="font-bold text-amber-900">Plan Pro ($25 USD/mes)</span> y desbloquear el servicio al instante.
                                      </p>
                                  </div>
                              </div>
                              <a
                                  href="https://supabase.com/dashboard/project/vkzzfccktctoljvkmwsz/settings/billing"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-bold rounded-xl shadow transition shrink-0"
                              >
                                  <span>Ir Directo a Facturación</span>
                                  <ExternalLink className="h-4 w-4" />
                              </a>
                          </div>

                          {/* Pasos Numerados */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-5">
                              {/* Paso 1 */}
                              <div className="bg-white rounded-xl p-4 border border-amber-200 shadow-sm flex items-start gap-3">
                                  <div className="h-8 w-8 rounded-full bg-amber-600 text-white font-black text-sm flex items-center justify-center shrink-0 shadow">
                                      1
                                  </div>
                                  <div className="text-xs sm:text-sm text-slate-700 space-y-1">
                                      <p className="font-bold text-slate-900">Inicia Sesión en Supabase</p>
                                      <p className="text-slate-600">
                                          Haz clic en el botón verde superior <strong>"Ir al Dashboard"</strong> o ingresa a <a href="https://supabase.com" target="_blank" rel="noopener noreferrer" className="text-emerald-700 font-semibold underline">supabase.com</a> con el usuario y clave indicados arriba.
                                      </p>
                                  </div>
                              </div>

                              {/* Paso 2 */}
                              <div className="bg-white rounded-xl p-4 border border-amber-200 shadow-sm flex items-start gap-3">
                                  <div className="h-8 w-8 rounded-full bg-amber-600 text-white font-black text-sm flex items-center justify-center shrink-0 shadow">
                                      2
                                  </div>
                                  <div className="text-xs sm:text-sm text-slate-700 space-y-1">
                                      <p className="font-bold text-slate-900">Entra a Facturación (Billing)</p>
                                      <p className="text-slate-600">
                                          Selecciona el proyecto <strong>vkzzfccktctoljvkmwsz</strong>, haz clic en el engranaje <strong>Project Settings (⚙️)</strong> abajo a la izquierda y elige <strong>Billing</strong>.
                                      </p>
                                  </div>
                              </div>

                              {/* Paso 3 */}
                              <div className="bg-white rounded-xl p-4 border border-amber-200 shadow-sm flex items-start gap-3">
                                  <div className="h-8 w-8 rounded-full bg-amber-600 text-white font-black text-sm flex items-center justify-center shrink-0 shadow">
                                      3
                                  </div>
                                  <div className="text-xs sm:text-sm text-slate-700 space-y-1">
                                      <p className="font-bold text-slate-900">Selecciona el Plan Básico (Pro)</p>
                                      <p className="text-slate-600">
                                          En el bloque de suscripción (Subscription Plan), pulsa en <strong>"Upgrade to Pro"</strong> ($25 USD al mes). Es el plan de pago más básico y recomendado.
                                      </p>
                                  </div>
                              </div>

                              {/* Paso 4 */}
                              <div className="bg-white rounded-xl p-4 border border-amber-200 shadow-sm flex items-start gap-3">
                                  <div className="h-8 w-8 rounded-full bg-emerald-600 text-white font-black text-sm flex items-center justify-center shrink-0 shadow">
                                      4
                                  </div>
                                  <div className="text-xs sm:text-sm text-slate-700 space-y-1">
                                      <p className="font-bold text-slate-900">Paga con Tarjeta y ¡Listo!</p>
                                      <p className="text-slate-600">
                                          Coloca los datos de tu tarjeta bancaria y presiona <strong>"Confirm / Upgrade"</strong>. La cuota bloqueada se elimina y el servicio se reanuda de inmediato.
                                      </p>
                                  </div>
                              </div>
                          </div>

                          {/* Notas importantes */}
                          <div className="mt-5 p-3.5 bg-amber-100/70 border border-amber-300 rounded-xl text-xs text-amber-950 flex items-start gap-2.5">
                              <AlertCircle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                              <div>
                                  <p className="font-bold">Nota técnica para el Administrador:</p>
                                  <p>
                                      <strong>No es necesario ejecutar ningún código SQL</strong> para el cambio de plan: Supabase gestiona la actualización y facturación directamente. Todos los viajes, operadores, unidades y fotos se mantienen 100% seguros e intactos.
                                  </p>
                              </div>
                          </div>
                      </div>

                      {/* Información de ayuda para el administrador */}
                      <div className="border border-slate-200 rounded-xl p-5 bg-slate-50">
                          <h4 className="font-bold text-slate-800 text-sm mb-3 flex items-center gap-2">
                              <Building2 className="h-4 w-4 text-slate-600" /> Otras acciones disponibles en Supabase:
                          </h4>
                          <ul className="text-xs text-slate-600 space-y-2 list-disc list-inside">
                              <li><span className="font-semibold text-slate-800">Table Editor:</span> Consulta y edición manual de viajes, unidades y usuarios.</li>
                              <li><span className="font-semibold text-slate-800">Billing / Settings:</span> Verificar el estado del consumo de cuotas de transferencia (egress) o facturas descargables.</li>
                              <li><span className="font-semibold text-slate-800">SQL Editor:</span> Ejecutar sentencias SQL, consultas avanzadas y respaldos periódicos si es necesario.</li>
                          </ul>
                      </div>
                  </div>
              </div>
          </div>
      )}

      {/* MÓDULO DE GASTOS Y CENTRO DE COSTOS (NUEVO) */}
      {activeTab === 'EXPENSES' && (
          <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
              {/* Banner de Cabecera con Métricas y Descargas */}
              <div className="bg-gradient-to-r from-amber-600 via-amber-700 to-slate-900 rounded-2xl p-6 text-white shadow-lg flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                  <div>
                      <div className="flex items-center space-x-3 mb-2">
                          <div className="p-2.5 bg-white/10 rounded-xl backdrop-blur-sm border border-white/20">
                              <Wallet className="h-7 w-7 text-amber-300" />
                          </div>
                          <div>
                              <h2 className="text-2xl font-black tracking-tight">Centro de Costos y Gastos</h2>
                              <p className="text-amber-100 text-sm">Auditoría, edición y descarga de gastos reportados por operadores</p>
                          </div>
                      </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                      <button
                          type="button"
                          onClick={() => exportMasterDatabaseExcel(trips.filter(t => filterByDateRange(t.date, activeDateRange)), operatorsList, unitsList, activeDateRange.label)}
                          className="flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl shadow-lg transition text-xs sm:text-sm active:scale-95"
                          title="Descargar Base de Datos consolidada en Excel (34 columnas, 1 fila por viaje)"
                      >
                          <FileSpreadsheet className="h-4 w-4" />
                          <span>BD Maestra (Excel)</span>
                      </button>
                      <button
                          type="button"
                          onClick={() => exportMasterDatabasePDF(trips.filter(t => filterByDateRange(t.date, activeDateRange)), operatorsList, unitsList, activeDateRange.label)}
                          className="flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl shadow-lg transition text-xs sm:text-sm active:scale-95 border border-white/20"
                          title="Descargar Base de Datos consolidada en PDF formato sábana horizontal (34 columnas)"
                      >
                          <FileText className="h-4 w-4" />
                          <span>BD Maestra (PDF)</span>
                      </button>
                      <button
                          type="button"
                          onClick={() => exportExpensesExcel(filteredFlatExpenses, activeDateRange.label)}
                          className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl shadow-lg transition text-xs sm:text-sm active:scale-95"
                          title="Descargar detalle de gastos filtrados en archivo Excel"
                      >
                          <FileSpreadsheet className="h-4 w-4" />
                          <span>Descargar Excel (Detalle)</span>
                      </button>
                      <button
                          type="button"
                          onClick={() => exportExpensesPDF(filteredFlatExpenses, activeDateRange.label)}
                          className="flex items-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl shadow-lg transition text-xs sm:text-sm active:scale-95"
                          title="Descargar reporte formal de gastos filtrado en PDF"
                      >
                          <FileText className="h-4 w-4" />
                          <span>Descargar PDF</span>
                      </button>
                  </div>
              </div>

              {/* Selector de Rango de Fechas para Gastos */}
              {renderDateFilterToolbar(`Filtro: ${activeDateRange.label} (${filteredFlatExpenses.length} de ${allFlatExpenses.length} conceptos)`)}

              {/* Tarjetas de Resumen Financiero Filtradas */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                      <p className="text-xs font-bold text-slate-500 uppercase">Total Acumulado</p>
                      <p className="text-xl sm:text-2xl font-black text-slate-900 mt-1">
                          ${filteredFlatExpenses.reduce((s, e) => s + e.amount, 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-1">{filteredFlatExpenses.length} conceptos en el período</p>
                  </div>
                  <div className="bg-white p-4 rounded-xl border border-indigo-100 shadow-sm">
                      <p className="text-xs font-bold text-indigo-600 uppercase">Operativo (Casetas/Maniobras)</p>
                      <p className="text-xl sm:text-2xl font-black text-indigo-900 mt-1">
                          ${filteredFlatExpenses.filter(e => e.category === 'OPERATIVO').reduce((s, e) => s + e.amount, 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </p>
                      <span className="text-[10px] font-bold bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded mt-1 inline-block">Operativo</span>
                  </div>
                  <div className="bg-white p-4 rounded-xl border border-emerald-100 shadow-sm">
                      <p className="text-xs font-bold text-emerald-600 uppercase">Gastos de Viaje (Viáticos)</p>
                      <p className="text-xl sm:text-2xl font-black text-emerald-900 mt-1">
                          ${filteredFlatExpenses.filter(e => e.category === 'GASTOS').reduce((s, e) => s + e.amount, 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </p>
                      <span className="text-[10px] font-bold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded mt-1 inline-block">Viáticos / Comidas</span>
                  </div>
                  <div className="bg-white p-4 rounded-xl border border-orange-100 shadow-sm">
                      <p className="text-xs font-bold text-orange-600 uppercase">Mantenimiento / Taller</p>
                      <p className="text-xl sm:text-2xl font-black text-orange-900 mt-1">
                          ${filteredFlatExpenses.filter(e => e.category === 'MANTENIMIENTO').reduce((s, e) => s + e.amount, 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </p>
                      <span className="text-[10px] font-bold bg-orange-50 text-orange-700 px-2 py-0.5 rounded mt-1 inline-block">Mantenimiento</span>
                  </div>
              </div>

              {/* Filtros y Buscador */}
              <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 flex flex-col sm:flex-row gap-3 items-center justify-between">
                  <div className="relative w-full sm:w-80">
                      <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                      <input
                          type="text"
                          placeholder="Buscar por viaje, operador, concepto..."
                          value={expenseSearch}
                          onChange={(e) => setExpenseSearch(e.target.value)}
                          className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-800 placeholder-slate-400 focus:bg-white focus:ring-2 focus:ring-amber-500 outline-none"
                      />
                  </div>
                  <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto pb-1 sm:pb-0">
                      {(['ALL', 'OPERATIVO', 'GASTOS', 'MANTENIMIENTO'] as const).map((cat) => (
                          <button
                              key={cat}
                              type="button"
                              onClick={() => setExpenseCategoryFilter(cat)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                                  expenseCategoryFilter === cat
                                      ? 'bg-slate-900 text-white'
                                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                          >
                              {cat === 'ALL' ? 'Todos' : cat === 'GASTOS' ? 'Gastos Viaje' : cat}
                          </button>
                      ))}
                  </div>
              </div>

              {/* Tabla de Gastos con Opciones de Edición y Borrado */}
              <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                  <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-slate-200">
                          <thead className="bg-slate-50">
                              <tr>
                                  <th className="px-5 py-3.5 text-left text-xs font-black text-slate-500 uppercase tracking-wider">Viaje / Fecha</th>
                                  <th className="px-5 py-3.5 text-left text-xs font-black text-slate-500 uppercase tracking-wider">Operador / Unidad</th>
                                  <th className="px-5 py-3.5 text-left text-xs font-black text-slate-500 uppercase tracking-wider">Categoría</th>
                                  <th className="px-5 py-3.5 text-left text-xs font-black text-slate-500 uppercase tracking-wider">Concepto y Detalle</th>
                                  <th className="px-5 py-3.5 text-right text-xs font-black text-slate-500 uppercase tracking-wider">Monto</th>
                                  <th className="px-5 py-3.5 text-center text-xs font-black text-slate-500 uppercase tracking-wider">Evidencia</th>
                                  <th className="px-5 py-3.5 text-right text-xs font-black text-slate-500 uppercase tracking-wider">Acciones</th>
                              </tr>
                          </thead>
                          <tbody className="bg-white divide-y divide-slate-100">
                              {filteredFlatExpenses.length === 0 ? (
                                  <tr>
                                      <td colSpan={7} className="px-6 py-12 text-center text-slate-400 font-medium">
                                          <Wallet className="h-10 w-10 mx-auto text-slate-300 mb-2" />
                                          No se encontraron gastos con los filtros seleccionados
                                      </td>
                                  </tr>
                              ) : (
                                  filteredFlatExpenses.map((expense, idx) => (
                                      <tr key={`${expense.recordId}_${idx}`} className="hover:bg-slate-50/80 transition-colors">
                                          <td className="px-5 py-3.5 whitespace-nowrap">
                                              <span className="font-bold text-slate-900 text-sm">{expense.tripCode}</span>
                                              <p className="text-xs text-slate-500">{expense.dateStr}</p>
                                          </td>
                                          <td className="px-5 py-3.5 whitespace-nowrap">
                                              <p className="text-sm font-bold text-slate-800">{expense.operatorName}</p>
                                              <p className="text-xs text-slate-500 font-mono">
                                                  {expense.eco && expense.eco !== 'N/A' && expense.eco !== expense.plate ? (
                                                      <>ECO: <span className="font-bold text-slate-700">{expense.eco}</span> • Placa: {expense.plate}</>
                                                  ) : (
                                                      <>Unidad: {expense.plate}</>
                                                  )}
                                              </p>
                                          </td>
                                          <td className="px-5 py-3.5 whitespace-nowrap">
                                              <span className={`text-[10px] font-black px-2.5 py-1 rounded-full uppercase tracking-wider ${
                                                  expense.category === 'OPERATIVO' ? 'bg-indigo-100 text-indigo-700 border border-indigo-200' :
                                                  expense.category === 'GASTOS' ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' :
                                                  'bg-orange-100 text-orange-700 border border-orange-200'
                                              }`}>
                                                  {expense.category}
                                              </span>
                                          </td>
                                          <td className="px-5 py-3.5">
                                              <p className="text-sm font-semibold text-slate-900">{expense.concept}</p>
                                              {(expense.liters || expense.odometer) && (
                                                  <p className="text-xs text-slate-500 mt-0.5">
                                                      {expense.liters && `${expense.liters} L ${expense.pricePerLiter ? `@ $${expense.pricePerLiter}/L` : ''}`}
                                                      {expense.odometer && ` • Odom: ${expense.odometer.toLocaleString()} km`}
                                                  </p>
                                              )}
                                          </td>
                                          <td className="px-5 py-3.5 whitespace-nowrap text-right">
                                              <span className="font-black text-slate-900 text-sm">
                                                  ${Number(expense.amount).toFixed(2)}
                                              </span>
                                          </td>
                                          <td className="px-5 py-3.5 whitespace-nowrap text-center">
                                              {expense.evidenceUrl ? (
                                                  <button
                                                      type="button"
                                                      onClick={() => setSelectedImage(expense.evidenceUrl!)}
                                                      className="relative inline-block group"
                                                      title="Ver foto del ticket"
                                                  >
                                                      <img
                                                          src={expense.evidenceUrl}
                                                          alt="Ticket"
                                                          className="h-10 w-10 object-cover rounded-lg border border-slate-200 group-hover:scale-105 transition shadow-sm mx-auto"
                                                      />
                                                  </button>
                                              ) : (
                                                  <span className="text-xs text-slate-400">Sin foto</span>
                                              )}
                                          </td>
                                          <td className="px-5 py-3.5 whitespace-nowrap text-right">
                                              <div className="flex items-center justify-end gap-1.5">
                                                  <button
                                                      type="button"
                                                      onClick={() => {
                                                          const tr = trips.find(t => t.id === expense.tripId);
                                                          const rec = tr?.extraCosts?.find(r => r.id === expense.recordId);
                                                          if (rec) handleOpenEditExpense(expense.tripId, rec);
                                                      }}
                                                      className="p-2 bg-blue-50 text-blue-600 hover:bg-blue-100 rounded-lg transition"
                                                      title="Editar Gasto"
                                                  >
                                                      <Pencil className="h-4 w-4" />
                                                  </button>
                                                  <button
                                                      type="button"
                                                      onClick={() => handleDeleteExpense(expense.tripId, expense.recordId)}
                                                      className="p-2 bg-red-50 text-red-600 hover:bg-red-100 rounded-lg transition"
                                                      title="Borrar Gasto"
                                                  >
                                                      <Trash2 className="h-4 w-4" />
                                                  </button>
                                              </div>
                                          </td>
                                      </tr>
                                  ))
                              )}
                          </tbody>
                      </table>
                  </div>
              </div>
          </div>
      )}

      {/* MODAL DE EDICIÓN DE GASTO */}
      {editingExpense && (
          <div className="fixed inset-0 z-[2200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
              <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-xl w-full overflow-hidden animate-in zoom-in-95 duration-200">
                  <div className="bg-slate-900 p-4 text-white flex justify-between items-center">
                      <div className="flex items-center gap-2">
                          <Pencil className="h-5 w-5 text-amber-400" />
                          <h3 className="font-bold text-base">Editar Gasto Registrado ({editingExpense.tripCode})</h3>
                      </div>
                      <button onClick={handleCancelEditExpense} className="hover:bg-white/20 rounded p-1 transition">
                          <X className="h-5 w-5" />
                      </button>
                  </div>

                  <form onSubmit={handleSaveEditedExpense} className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
                      <div>
                          <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Categoría del Gasto</label>
                          <select
                              value={editingExpense.category}
                              onChange={(e) => setEditingExpense({ ...editingExpense, category: e.target.value as any })}
                              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-800 outline-none focus:bg-white focus:ring-2 focus:ring-amber-500"
                          >
                              <option value="OPERATIVO">OPERATIVO (Casetas, Maniobras, Permisos)</option>
                              <option value="GASTOS">GASTOS (Viáticos, Comidas, Hotel)</option>
                              <option value="MANTENIMIENTO">MANTENIMIENTO (Taller, Refacciones, Lavado)</option>
                          </select>
                      </div>

                      <div className="space-y-3">
                          <div className="flex justify-between items-center">
                              <label className="text-xs font-bold text-slate-600 uppercase">Conceptos y Montos</label>
                              <button
                                  type="button"
                                  onClick={handleAddExpenseItemRow}
                                  className="text-xs font-bold text-amber-600 hover:text-amber-800 flex items-center gap-1"
                              >
                                  <Plus className="h-3.5 w-3.5" /> Agregar Concepto
                              </button>
                          </div>

                          {editingExpense.items.map((item, idx) => (
                              <div key={idx} className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                                  <div className="flex items-center gap-2">
                                      <input
                                          type="text"
                                          placeholder="Descripción del concepto (ej. Caseta Palmillas)"
                                          value={item.concept}
                                          onChange={(e) => handleExpenseItemChange(idx, 'concept', e.target.value)}
                                          className="flex-1 bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-amber-500 font-medium"
                                          required
                                      />
                                      <div className="relative w-32 shrink-0">
                                          <DollarSign className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                                          <input
                                              type="number"
                                              step="0.01"
                                              placeholder="0.00"
                                              value={item.amount}
                                              onChange={(e) => handleExpenseItemChange(idx, 'amount', e.target.value)}
                                              className="w-full pl-7 pr-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 font-mono font-bold outline-none focus:ring-2 focus:ring-amber-500"
                                              required
                                          />
                                      </div>
                                      {editingExpense.items.length > 1 && (
                                          <button
                                              type="button"
                                              onClick={() => handleRemoveExpenseItemRow(idx)}
                                              className="p-2 text-red-500 hover:text-red-700 hover:bg-red-50 rounded-lg transition"
                                              title="Eliminar fila"
                                          >
                                              <Trash2 className="h-4 w-4" />
                                          </button>
                                      )}
                                  </div>
                              </div>
                          ))}
                      </div>

                      {/* Total calculado */}
                      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex justify-between items-center">
                          <span className="text-xs font-bold text-amber-900 uppercase">Total Actualizado:</span>
                          <span className="text-lg font-black text-amber-950 font-mono">
                              ${editingExpense.items.reduce((s, it) => s + (Number(it.amount) || 0), 0).toFixed(2)}
                          </span>
                      </div>

                      <div className="flex gap-3 pt-2">
                          <button
                              type="button"
                              onClick={handleCancelEditExpense}
                              className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold py-2.5 rounded-xl transition text-sm"
                          >
                              Cancelar
                          </button>
                          <button
                              type="submit"
                              disabled={isSavingExpenseEdit}
                              className="flex-1 bg-amber-600 hover:bg-amber-700 text-white font-bold py-2.5 rounded-xl shadow transition text-sm flex items-center justify-center gap-2"
                          >
                              {isSavingExpenseEdit ? <Loader className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                              <span>{isSavingExpenseEdit ? 'Guardando...' : 'Guardar Cambios'}</span>
                          </button>
                      </div>
                  </form>
              </div>
          </div>
      )}

      {selectedImage && (
          <div className="fixed inset-0 z-[2100] bg-black/90 flex items-center justify-center p-4 animate-in fade-in duration-200" onClick={() => setSelectedImage(null)}><button className="absolute top-4 right-4 text-white p-2 hover:bg-white/10 rounded-full"><X className="h-8 w-8" /></button><img src={selectedImage} className="max-w-full max-h-full object-contain rounded shadow-2xl" alt="Full screen" onClick={(e) => e.stopPropagation()} /></div>
      )}

      {selectedTripForMonitor && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[2000] flex items-center justify-center p-4 animate-in fade-in duration-200">
            <div className="bg-white w-full max-w-lg max-h-[85vh] rounded-2xl shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
                <div className="bg-slate-900 text-white px-5 py-4 flex justify-between items-center shrink-0">
                    <div>
                        <div className="flex items-center space-x-2">
                            <h2 className="text-lg font-bold tracking-tight">{selectedTripForMonitor.plate}</h2>
                            <span className={`px-2.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider ${
                                selectedTripForMonitor.status === TripStatus.COMPLETED ? 'bg-slate-700 text-slate-100' :
                                (selectedTripForMonitor.hasIncident || selectedTripForMonitor.status === TripStatus.INCIDENT) ? 'bg-red-600 text-white animate-pulse' : 
                                selectedTripForMonitor.status === TripStatus.DELIVERING ? 'bg-purple-600 text-white' :
                                selectedTripForMonitor.status === TripStatus.RETURNING_EMPTY ? 'bg-amber-500 text-slate-950 font-black' :
                                selectedTripForMonitor.status === TripStatus.REVIEWED ? 'bg-emerald-600 text-white' :
                                selectedTripForMonitor.status === TripStatus.PENDING_ACCEPTANCE ? 'bg-amber-400 text-slate-950 font-bold' :
                                'bg-blue-600 text-white'
                            }`}>
                                {selectedTripForMonitor.status}
                            </span>
                        </div>
                        <p className="text-slate-400 text-xs">{selectedTripForMonitor.client}</p>
                    </div>
                    
                    <div className="flex items-center space-x-2">
                        <button
                            type="button"
                            onClick={() => exportTripAssignmentPDF(selectedTripForMonitor, operatorsList, unitsList)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-cyan-700 hover:bg-cyan-600 text-white text-xs font-bold rounded-full transition-colors"
                            title="Descargar Asignación de Viaje (PDF)"
                        >
                            <Download className="h-3.5 w-3.5" />
                            <span>PDF Asignación</span>
                        </button>
                        <button 
                            type="button"
                            onClick={() => handleShareEvidence(selectedTripForMonitor)} 
                            className="p-2 bg-white/10 hover:bg-blue-500 rounded-full transition-colors"
                            title="Compartir Evidencias"
                        >
                            <Share2 className="h-4 w-4" />
                        </button>
                        <button 
                            type="button"
                            onClick={(e) => handleDeleteClick(e, selectedTripForMonitor.id)} 
                            className="p-2 bg-white/10 hover:bg-red-600 text-red-300 hover:text-white rounded-full transition-colors"
                            title="Eliminar Viaje de la Base de Datos"
                        >
                            <Trash2 className="h-4 w-4" />
                        </button>
                        <button 
                            type="button"
                            onClick={() => setSelectedTripForMonitor(null)} 
                            className="p-2 bg-white/10 hover:bg-red-500 rounded-full transition-colors"
                        >
                            <X className="h-4 w-4" />
                        </button>
                    </div>
                </div>
                
                <div className="bg-slate-800 px-5 py-2 flex justify-between items-center border-t border-slate-700">
                    <div className="flex items-center space-x-2 text-xs text-slate-300">
                        <Gauge className="h-4 w-4 text-emerald-400" />
                        <span>Inicio: <strong className="text-white">{selectedTripForMonitor.odometerStart ? `${selectedTripForMonitor.odometerStart} KM` : '---'}</strong></span>
                    </div>
                    <div className="flex items-center space-x-2 text-xs text-slate-300">
                         <Gauge className="h-4 w-4 text-red-400" />
                        <span>Fin: <strong className="text-white">{selectedTripForMonitor.odometerEnd ? `${selectedTripForMonitor.odometerEnd} KM` : '---'}</strong></span>
                    </div>
                </div>

                {lastLocation && (
                    <div className="bg-blue-50 border-b border-blue-100 px-5 py-3 flex items-center justify-between">
                        <div className="flex items-center space-x-3">
                            <div className="bg-blue-200 p-2 rounded-full">
                                <Share2 className="h-4 w-4 text-blue-800" />
                            </div>
                            <div>
                                <p className="text-[10px] font-bold text-blue-400 uppercase tracking-wider">Última Ubicación Compartida</p>
                                <p className="text-xs font-bold text-slate-700">
                                    {new Date(lastLocation.timestamp).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})} - {lastLocation.label || 'Reporte Manual'}
                                </p>
                            </div>
                        </div>
                        <a 
                            href={`https://www.google.com/maps/search/?api=1&query=${lastLocation.lat},${lastLocation.lng}`} 
                            target="_blank" 
                            rel="noreferrer"
                            className="text-[10px] font-bold text-blue-600 bg-white border border-blue-200 px-3 py-1.5 rounded-lg hover:bg-blue-600 hover:text-white transition-colors"
                        >
                            VER MAPA
                        </a>
                    </div>
                )}
                
                <div className="flex-1 overflow-y-auto bg-slate-50 relative">
                    {selectedTripForMonitor.evidenceStatus === 'PENDING' && (
                        <div className="bg-white border-b border-yellow-200 p-4 sticky top-0 z-10 shadow-sm">
                            <div className="flex items-center mb-2 text-yellow-700 font-bold uppercase text-xs">
                                <AlertCircle className="h-4 w-4 mr-2" /> Validación Requerida
                            </div>
                            <div className="grid grid-cols-2 gap-2 mb-3">
                                {(selectedTripForMonitor.evidence || [])
                                    .filter(e => e.stageIndex === selectedTripForMonitor.currentStageIndex) 
                                    .map(e => (<SafeImage key={e.id} src={e.url} alt="review" className="w-full h-24 rounded-lg border border-slate-200 object-cover" onClick={() => setSelectedImage(e.url)} />))
                                }
                            </div>
                            <div className="flex gap-2">
                                <button onClick={() => setShowRejectionMenu(true)} className="flex-1 bg-white border border-red-200 text-red-600 text-xs font-bold py-2 rounded-lg hover:bg-red-50">RECHAZAR</button>
                                <button onClick={() => handleApproveEvidence(selectedTripForMonitor)} className="flex-1 bg-green-600 text-white text-xs font-bold py-2 rounded-lg hover:bg-green-700 active:scale-95 transition-transform">APROBAR</button>
                            </div>
                             {showRejectionMenu && (
                                <div className="mt-2 bg-slate-50 p-2 rounded border border-slate-200">
                                    <div className="space-y-1">
                                        {REJECTION_REASONS.map(reason => (
                                            <button key={reason} onClick={() => handleRejectEvidence(selectedTripForMonitor, reason)} className="w-full text-left text-xs px-2 py-1.5 bg-white rounded hover:bg-red-50 text-slate-700 hover:text-red-700 border border-transparent hover:border-red-100 block">
                                                {reason}
                                            </button>
                                        ))}
                                    </div>
                                    <button onClick={() => setShowRejectionMenu(false)} className="w-full text-center text-[10px] text-slate-400 mt-2 underline">Cancelar</button>
                                </div>
                            )}
                        </div>
                    )}

                    {/* SECCIÓN DE GASTOS Y COSTOS */}
                    {selectedTripForMonitor.extraCosts && selectedTripForMonitor.extraCosts.length > 0 && (
                        <div className="bg-white m-5 rounded-xl border border-slate-200 overflow-hidden shadow-sm">
                            <div className="bg-slate-100 px-4 py-2 border-b border-slate-200">
                                <h3 className="text-xs font-black text-slate-600 uppercase">Centro de Costos</h3>
                            </div>
                            <div className="divide-y divide-slate-100">
                                {(selectedTripForMonitor.extraCosts || []).map((record, idx) => (
                                    <div key={idx} className="p-3">
                                        <div className="flex justify-between items-center mb-1">
                                            <div className="flex items-center gap-2">
                                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                                                    record.category === 'OPERATIVO' ? 'bg-indigo-100 text-indigo-700' :
                                                    record.category === 'GASTOS' ? 'bg-emerald-100 text-emerald-700' : 'bg-orange-100 text-orange-700'
                                                }`}>
                                                    {record.category}
                                                </span>
                                                <span className="text-xs text-slate-400">{new Date(record.timestamp).toLocaleDateString()}</span>
                                            </div>
                                            <div className="flex items-center gap-1">
                                                <button
                                                    type="button"
                                                    onClick={() => handleOpenEditExpense(selectedTripForMonitor.id, record)}
                                                    className="p-1 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded transition"
                                                    title="Editar este gasto"
                                                >
                                                    <Pencil className="h-3.5 w-3.5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeleteExpense(selectedTripForMonitor.id, record.id)}
                                                    className="p-1 text-red-500 hover:text-red-700 hover:bg-red-50 rounded transition"
                                                    title="Borrar este gasto"
                                                >
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                </button>
                                            </div>
                                        </div>
                                        <div className="pl-1 border-l-2 border-slate-200 space-y-1 mt-2">
                                            {record.items.map((item, i) => (
                                                <div key={i} className="flex justify-between text-xs">
                                                    <span className="text-slate-600">
                                                        {item.concept}
                                                        {item.liters && ` (${item.liters}L @ $${item.pricePerLiter})`}
                                                    </span>
                                                    {/* FIX: Force Number conversion to prevent crash on string values */}
                                                    <span className="font-bold text-slate-900">${Number(item.amount).toFixed(2)}</span>
                                                </div>
                                            ))}
                                        </div>
                                        
                                        {/* EVIDENCIA FOTOGRÁFICA DEL GASTO */}
                                        {record.evidence && record.evidence.length > 0 && (
                                            <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                                                {record.evidence.map((ev, evIdx) => (
                                                    <SafeImage key={evIdx} src={ev.url} alt="Evidencia Gasto" className="h-10 w-10 rounded-lg border border-slate-200 flex-shrink-0" onClick={() => setSelectedImage(ev.url)} />
                                                ))}
                                            </div>
                                        )}

                                        <div className="mt-2 text-right border-t border-slate-50 pt-1">
                                            {/* FIX: Force Number conversion for total */}
                                            <span className="text-xs font-black text-slate-800">Total: ${Number(record.total).toFixed(2)}</span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    <div className="p-5">
                        <div className="relative pl-2 space-y-0">
                            <div className="absolute left-[19px] top-2 bottom-2 w-0.5 bg-slate-200 rounded-full -z-10"></div>
                            {TRIP_STAGES.map((stage, index) => {
                                const isCompleted = index < selectedTripForMonitor.currentStageIndex;
                                const isCurrent = index === selectedTripForMonitor.currentStageIndex;

                                return (
                                    <div key={stage.key} className="flex items-center py-2 group">
                                        <div className={`
                                            h-10 w-10 rounded-full flex items-center justify-center border-2 z-10 shrink-0 mr-4 transition-colors duration-300 bg-white
                                            ${isCompleted ? 'border-slate-800 text-slate-800' : 
                                              isCurrent ? 'border-amber-400 text-amber-500 ring-2 ring-amber-100' : 
                                              'border-slate-200 text-slate-300'}
                                        `}>
                                            {isCompleted ? <CheckCircle2 className="h-5 w-5" /> : 
                                             isCurrent ? <div className="h-2.5 w-2.5 bg-amber-500 rounded-full animate-pulse" /> :
                                             <Circle className="h-4 w-4" />}
                                        </div>

                                        <div className={`flex-1 px-4 py-2 rounded-lg border transition-all duration-200 ${
                                            isCurrent ? 'bg-white border-amber-200 shadow-sm translate-x-1' : 'border-transparent'
                                        }`}>
                                            <div className="flex justify-between items-center gap-2">
                                                <span className={`text-xs sm:text-sm font-bold uppercase tracking-tight ${isCurrent ? 'text-slate-900' : isCompleted ? 'text-slate-700' : 'text-slate-300'}`}>
                                                    {stage.label}
                                                </span>
                                                {(() => {
                                                    const stageDate = getStageFormattedDate(selectedTripForMonitor, index);
                                                    if (stageDate && stageDate !== '-') {
                                                        return (
                                                            <span className="font-mono text-xs sm:text-sm font-black text-slate-900 tracking-tight shrink-0 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded shadow-sm">
                                                                {stageDate}
                                                            </span>
                                                        );
                                                    }
                                                    if (isCurrent) {
                                                        return (
                                                            <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200 shrink-0">
                                                                En curso
                                                            </span>
                                                        );
                                                    }
                                                    return null;
                                                })()}
                                            </div>
                                            
                                            {/* Evidencia de esta etapa */}
                                            {selectedTripForMonitor.evidence && selectedTripForMonitor.evidence.filter(ev => ev.stageIndex === index).length > 0 && (
                                                <div className="mt-3 grid grid-cols-3 sm:grid-cols-4 gap-2">
                                                    {selectedTripForMonitor.evidence.filter(ev => ev.stageIndex === index).map((ev, idx) => (
                                                        <div key={ev.id || idx} className="relative group aspect-square shadow-sm rounded-lg overflow-hidden border border-slate-200">
                                                            <SafeImage 
                                                                src={ev.url} 
                                                                alt={`Evidencia ${stage.label} ${idx + 1}`} 
                                                                className="w-full h-full object-cover cursor-pointer hover:scale-110 transition-transform duration-300" 
                                                                onClick={() => setSelectedImage(ev.url)} 
                                                            />
                                                            <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent text-white p-1 pt-4">
                                                                <div className="flex justify-between items-center text-[8px] font-bold px-1">
                                                                    <span>{new Date(ev.timestamp).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</span>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* SECCIÓN VISUAL DE AUDITORÍA Y LÍNEA DE TIEMPO (FECHA Y HORA EXACTA) */}
                    {(() => {
                        const monitorEvents = buildFullTripEventLog(
                            selectedTripForMonitor, 
                            resolveTripOperatorName(selectedTripForMonitor)
                        );
                        if (!monitorEvents || monitorEvents.length === 0) return null;

                        return (
                            <div className="bg-white m-5 mt-0 rounded-xl border border-slate-200 overflow-hidden shadow-sm">
                                <div className="bg-slate-900 text-white px-4 py-2.5 flex justify-between items-center">
                                    <div className="flex items-center space-x-2">
                                        <Clock className="h-4 w-4 text-amber-400" />
                                        <h3 className="text-xs font-black uppercase tracking-wider">Historial de Eventos y Trazabilidad</h3>
                                    </div>
                                    <span className="text-[10px] bg-white/20 px-2 py-0.5 rounded font-bold">
                                        {monitorEvents.length} eventos
                                    </span>
                                </div>
                                <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                                    {monitorEvents.map((evt, eIdx) => (
                                        <div key={evt.id || eIdx} className="p-3 hover:bg-slate-50 transition-colors">
                                            <div className="flex justify-between items-start gap-2 mb-1">
                                                <div className="flex items-center gap-2">
                                                    <span className={`text-[9px] font-bold px-2 py-0.5 rounded uppercase ${
                                                        evt.eventType === 'ASIGNACION' ? 'bg-blue-100 text-blue-700' :
                                                        evt.eventType === 'ACEPTACION' ? 'bg-emerald-100 text-emerald-700' :
                                                        evt.eventType === 'ETAPA' ? 'bg-amber-100 text-amber-700' :
                                                        evt.eventType === 'EVIDENCIA' ? 'bg-purple-100 text-purple-700' :
                                                        evt.eventType === 'GASTO' ? 'bg-red-100 text-red-700' :
                                                        evt.eventType === 'UBICACION' ? 'bg-cyan-100 text-cyan-700' :
                                                        'bg-slate-100 text-slate-700'
                                                    }`}>
                                                        {evt.eventType}
                                                    </span>
                                                    <span className="text-[11px] font-bold text-slate-800">
                                                        {evt.description}
                                                    </span>
                                                </div>
                                                <span className="text-[10px] font-black text-blue-600 shrink-0 font-mono">
                                                    {evt.dateFormatted || formatFullDateTime(evt.timestamp)}
                                                </span>
                                            </div>
                                            <div className="flex justify-between items-center text-[10px] text-slate-400 pl-1">
                                                <span>Por: <strong className="text-slate-600">{evt.user || 'Sistema'}</strong></span>
                                                {evt.details && <span className="text-slate-500 italic max-w-[200px] truncate">{evt.details}</span>}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        );
                    })()}
                </div>
            </div>
        </div>
      )}
    </div>
  );
};
