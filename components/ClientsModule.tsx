import React, { useState, useRef, useMemo } from 'react';
import { ClientRoute } from '../types';
import {
  Building2,
  MapPin,
  Plus,
  Pencil,
  Trash2,
  Upload,
  FileSpreadsheet,
  Download,
  Search,
  Copy,
  Check,
  X,
  Link as LinkIcon,
  Save,
  Sparkles,
  AlertTriangle,
  Database,
  Loader
} from 'lucide-react';
import {
  SAMPLE_CLIENT_ROUTES,
  exportClientsCatalogExcel,
  exportClientsTemplateExcel,
  parseClientsImportFile
} from '../exportUtils';

interface ClientsModuleProps {
  clients: ClientRoute[];
  isTableMissing: boolean;
  onSaveClient: (data: Omit<ClientRoute, 'id'>, editingId: string | null) => Promise<void>;
  onBulkImportClients: (rows: Omit<ClientRoute, 'id'>[]) => Promise<{ inserted: number; duplicates: number }>;
  onDeleteClient: (id: string) => Promise<void>;
  onClose?: () => void;
}

const CLIENTES_TABLE_SQL = `CREATE TABLE IF NOT EXISTS clientes (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    cliente TEXT NOT NULL,
    proyecto TEXT DEFAULT '',
    lugar_carga TEXT DEFAULT '',
    direccion_carga TEXT DEFAULT '',
    lugar_descarga TEXT DEFAULT '',
    direccion_descarga TEXT DEFAULT '',
    maps_carga TEXT DEFAULT '',
    maps_descarga TEXT DEFAULT '',
    contacto_descarga TEXT DEFAULT ''
);

ALTER TABLE clientes ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'clientes' AND policyname = 'Public Read Clientes') THEN
        CREATE POLICY "Public Read Clientes" ON clientes FOR SELECT USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'clientes' AND policyname = 'Public Insert Clientes') THEN
        CREATE POLICY "Public Insert Clientes" ON clientes FOR INSERT WITH CHECK (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'clientes' AND policyname = 'Public Update Clientes') THEN
        CREATE POLICY "Public Update Clientes" ON clientes FOR UPDATE USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'clientes' AND policyname = 'Public Delete Clientes') THEN
        CREATE POLICY "Public Delete Clientes" ON clientes FOR DELETE USING (true);
    END IF;
END $$;`;

const EMPTY_FORM: Omit<ClientRoute, 'id'> = {
  cliente: '',
  proyecto: '',
  lugar_carga: '',
  direccion_carga: '',
  lugar_descarga: '',
  direccion_descarga: '',
  maps_carga: '',
  maps_descarga: '',
  contacto_descarga: ''
};

const inputStyle =
  'w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-lg text-slate-900 text-sm font-medium focus:ring-2 focus:ring-violet-500 focus:bg-white focus:border-violet-500 outline-none transition-all placeholder-slate-400';
const labelStyle = 'block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1.5';

export const ClientsModule: React.FC<ClientsModuleProps> = ({
  clients,
  isTableMissing,
  onSaveClient,
  onBulkImportClients,
  onDeleteClient,
  onClose
}) => {
  const [formData, setFormData] = useState<Omit<ClientRoute, 'id'>>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedClientFilter, setSelectedClientFilter] = useState<string>('ALL');
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'info' | 'error'; message: string } | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const uniqueClientNames = useMemo(() => {
    const map = new Map<string, string>();
    clients.forEach(c => {
      const clean = (c.cliente || '').trim();
      if (clean && !map.has(clean.toLowerCase())) {
        map.set(clean.toLowerCase(), clean);
      }
    });
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'es'));
  }, [clients]);

  const uniqueProjects = useMemo(() => {
    const map = new Map<string, string>();
    clients.forEach(c => {
      const clean = (c.proyecto || '').trim();
      if (clean && !map.has(clean.toLowerCase())) {
        map.set(clean.toLowerCase(), clean);
      }
    });
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'es'));
  }, [clients]);

  const filteredClients = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return clients.filter(c => {
      if (
        selectedClientFilter !== 'ALL' &&
        (c.cliente || '').trim().toLowerCase() !== selectedClientFilter.toLowerCase()
      ) {
        return false;
      }
      if (!q) return true;
      return (
        (c.cliente || '').toLowerCase().includes(q) ||
        (c.proyecto || '').toLowerCase().includes(q) ||
        (c.lugar_carga || '').toLowerCase().includes(q) ||
        (c.direccion_carga || '').toLowerCase().includes(q) ||
        (c.lugar_descarga || '').toLowerCase().includes(q) ||
        (c.direccion_descarga || '').toLowerCase().includes(q) ||
        (c.contacto_descarga || '').toLowerCase().includes(q)
      );
    });
  }, [clients, searchTerm, selectedClientFilter]);

  const handleClienteInputChange = (val: string) => {
    // Si coincide con un cliente ya registrado y aún no se ha llenado proyecto/carga, autocompletar el primero registrado
    const match = clients.find(c => c.cliente.trim().toLowerCase() === val.trim().toLowerCase());
    setFormData(prev => ({
      ...prev,
      cliente: val,
      proyecto: prev.proyecto || match?.proyecto || '',
      lugar_carga: prev.lugar_carga || match?.lugar_carga || '',
      direccion_carga: prev.direccion_carga || match?.direccion_carga || '',
      maps_carga: prev.maps_carga || match?.maps_carga || ''
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.cliente.trim()) {
      setStatusBanner({ type: 'error', message: 'El nombre del cliente es obligatorio.' });
      return;
    }
    setIsSaving(true);
    setStatusBanner(null);
    try {
      await onSaveClient(
        {
          cliente: formData.cliente.trim(),
          proyecto: formData.proyecto.trim(),
          lugar_carga: formData.lugar_carga.trim(),
          direccion_carga: formData.direccion_carga.trim(),
          lugar_descarga: formData.lugar_descarga.trim(),
          direccion_descarga: formData.direccion_descarga.trim(),
          maps_carga: (formData.maps_carga || '').trim(),
          maps_descarga: (formData.maps_descarga || '').trim(),
          contacto_descarga: (formData.contacto_descarga || '').trim()
        },
        editingId
      );
      setStatusBanner({
        type: 'success',
        message: editingId
          ? `Registro de "${formData.cliente.trim()}" actualizado correctamente.`
          : `Cliente / dirección de "${formData.cliente.trim()}" guardado y sincronizado con Nuevo Viaje.`
      });
      setFormData(EMPTY_FORM);
      setEditingId(null);
    } catch (err: any) {
      setStatusBanner({ type: 'error', message: `Error al guardar: ${err?.message || 'intenta de nuevo'}` });
    } finally {
      setIsSaving(false);
    }
  };

  const handleEditRow = (row: ClientRoute) => {
    setEditingId(row.id);
    setFormData({
      cliente: row.cliente || '',
      proyecto: row.proyecto || '',
      lugar_carga: row.lugar_carga || '',
      direccion_carga: row.direccion_carga || '',
      lugar_descarga: row.lugar_descarga || '',
      direccion_descarga: row.direccion_descarga || '',
      maps_carga: row.maps_carga || '',
      maps_descarga: row.maps_descarga || '',
      contacto_descarga: row.contacto_descarga || ''
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDuplicateForNewDestination = (row: ClientRoute) => {
    setEditingId(null);
    setFormData({
      cliente: row.cliente || '',
      proyecto: row.proyecto || '',
      lugar_carga: row.lugar_carga || '',
      direccion_carga: row.direccion_carga || '',
      maps_carga: row.maps_carga || '',
      lugar_descarga: '',
      direccion_descarga: '',
      maps_descarga: '',
      contacto_descarga: ''
    });
    setStatusBanner({
      type: 'info',
      message: `Datos de carga de "${row.cliente}" precargados. Solo ingresa el nuevo Lugar y Dirección de Descarga.`
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImporting(true);
    setStatusBanner(null);
    try {
      const { rows, skipped } = await parseClientsImportFile(file);
      if (rows.length === 0) {
        setStatusBanner({
          type: 'error',
          message:
            'No se encontraron filas válidas. Verifica que el archivo tenga las columnas: CLIENTE, PROYECTO, LUGAR CARGA, DIRECCION CARGA, LUGAR DESCARGA, DIRECCION DESCARGA.'
        });
        return;
      }
      const { inserted, duplicates } = await onBulkImportClients(rows);
      const summaryParts = [`${inserted} registro(s) importado(s)`];
      if (duplicates > 0) summaryParts.push(`${duplicates} duplicado(s) omitido(s)`);
      if (skipped > 0) summaryParts.push(`${skipped} fila(s) vacía(s) ignorada(s)`);
      setStatusBanner({
        type: 'success',
        message: `Importación completada desde "${file.name}": ${summaryParts.join(' · ')}.`
      });
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        message: `Error al leer el archivo: ${err?.message || 'formato no compatible'}`
      });
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleLoadSampleData = async () => {
    setIsImporting(true);
    setStatusBanner(null);
    try {
      const { inserted, duplicates } = await onBulkImportClients(SAMPLE_CLIENT_ROUTES);
      setStatusBanner({
        type: 'success',
        message:
          inserted > 0
            ? `Se cargaron ${inserted} registros de prueba (IEPSA y Talleres Gráficos de México).${duplicates > 0 ? ` (${duplicates} ya existían).` : ''}`
            : 'Los 6 registros de prueba ya se encuentran cargados en tu catálogo.'
      });
    } catch (err: any) {
      setStatusBanner({
        type: 'error',
        message: `No se pudieron cargar los datos de prueba: ${err?.message || ''}`
      });
    } finally {
      setIsImporting(false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(CLIENTES_TABLE_SQL);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      alert('No se pudo copiar automáticamente; copia el SQL desde setup.sql.');
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-300">
      {/* Aviso si aún no se ha creado la tabla clientes en Supabase */}
      {isTableMissing && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-black text-amber-900">
                Modo local temporal activo — falta crear la tabla <code className="bg-amber-100 px-1.5 py-0.5 rounded">clientes</code> en Supabase
              </p>
              <p className="text-xs text-amber-800 mt-0.5">
                Ya puedes probar todo el catálogo (incluye los 6 registros de prueba). Para sincronizar entre todos los dispositivos en la nube, ejecuta el SQL en tu proyecto de Supabase.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCopySql}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-black rounded-lg shadow-sm shrink-0 transition"
          >
            {copiedSql ? <Check className="h-4 w-4" /> : <Database className="h-4 w-4" />}
            <span>{copiedSql ? 'SQL Copiado' : 'Copiar SQL para Supabase'}</span>
          </button>
        </div>
      )}

      {/* Banner de estado */}
      {statusBanner && (
        <div
          className={`rounded-xl p-3.5 border flex items-center justify-between gap-3 text-sm font-semibold ${
            statusBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : statusBanner.type === 'error'
              ? 'bg-red-50 border-red-300 text-red-900'
              : 'bg-blue-50 border-blue-300 text-blue-900'
          }`}
        >
          <span>{statusBanner.message}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="p-1 rounded hover:bg-black/5 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Formulario de Registro / Edición de Cliente y Direcciones */}
      <div className="bg-white rounded-xl shadow-lg border border-gray-200 overflow-hidden">
        <div
          className={`p-4 text-white flex justify-between items-center ${
            editingId ? 'bg-blue-700' : 'bg-violet-700'
          }`}
        >
          <h3 className="font-bold text-lg flex items-center gap-2">
            {editingId ? <Pencil className="h-5 w-5" /> : <Building2 className="h-5 w-5" />}
            <span>
              {editingId
                ? 'Actualizar Cliente y Direcciones'
                : 'Registrar Cliente y Direcciones (Carga / Descarga)'}
            </span>
          </h3>
          {onClose && (
            <button
              type="button"
              onClick={() => {
                setFormData(EMPTY_FORM);
                setEditingId(null);
                onClose();
              }}
              className="hover:bg-white/20 rounded p-1 transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {/* Datalists para autocompletado rápido al dar de alta nuevas direcciones de un cliente existente */}
          <datalist id="clientes-existentes-list">
            {uniqueClientNames.map(name => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <datalist id="proyectos-existentes-list">
            {uniqueProjects.map(proj => (
              <option key={proj} value={proj} />
            ))}
          </datalist>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelStyle}>Cliente *</label>
              <input
                required
                list="clientes-existentes-list"
                type="text"
                className={inputStyle}
                placeholder="Ej. IEPSA, Talleres Gráficos de México..."
                value={formData.cliente}
                onChange={e => handleClienteInputChange(e.target.value)}
              />
            </div>
            <div>
              <label className={labelStyle}>Proyecto</label>
              <input
                list="proyectos-existentes-list"
                type="text"
                className={inputStyle}
                placeholder="Ej. SEP CURRICULARES, SECRETARIA DE MUJERES..."
                value={formData.proyecto}
                onChange={e => setFormData({ ...formData, proyecto: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Bloque Origen / Carga */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                <MapPin className="h-4 w-4 text-rose-600" />
                <span>Dirección de Carga (Origen)</span>
              </h4>
              <div>
                <label className={labelStyle}>Lugar Carga</label>
                <input
                  type="text"
                  className={inputStyle}
                  placeholder="Ej. Puebla, Felipe Pescador..."
                  value={formData.lugar_carga}
                  onChange={e => setFormData({ ...formData, lugar_carga: e.target.value })}
                />
              </div>
              <div>
                <label className={labelStyle}>Dirección Carga</label>
                <textarea
                  rows={2}
                  className={inputStyle}
                  placeholder="Calle, número, parque industrial, colonia, CP, ciudad..."
                  value={formData.direccion_carga}
                  onChange={e => setFormData({ ...formData, direccion_carga: e.target.value })}
                />
              </div>
              <div>
                <label className={labelStyle}>
                  Link Google Maps Carga <span className="font-normal text-slate-400">(Opcional)</span>
                </label>
                <div className="relative">
                  <LinkIcon className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                  <input
                    type="url"
                    className={`${inputStyle} pl-9`}
                    placeholder="https://maps.app.goo.gl/..."
                    value={formData.maps_carga || ''}
                    onChange={e => setFormData({ ...formData, maps_carga: e.target.value })}
                  />
                </div>
              </div>
            </div>

            {/* Bloque Destino / Descarga */}
            <div className="bg-violet-50/50 border border-violet-200 rounded-xl p-4 space-y-3">
              <h4 className="text-xs font-black text-violet-900 uppercase tracking-wider flex items-center gap-1.5">
                <MapPin className="h-4 w-4 text-violet-700" />
                <span>Dirección de Descarga (Destino)</span>
              </h4>
              <div>
                <label className={labelStyle}>Lugar Descarga</label>
                <input
                  type="text"
                  className={inputStyle}
                  placeholder="Ej. Tlaxcala, Guerrero, Chiapas..."
                  value={formData.lugar_descarga}
                  onChange={e => setFormData({ ...formData, lugar_descarga: e.target.value })}
                />
              </div>
              <div>
                <label className={labelStyle}>Dirección Descarga</label>
                <textarea
                  rows={2}
                  className={inputStyle}
                  placeholder="Calle, número, colonia, CP, municipio, estado..."
                  value={formData.direccion_descarga}
                  onChange={e => setFormData({ ...formData, direccion_descarga: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelStyle}>
                    Maps Descarga <span className="font-normal text-slate-400">(Opcional)</span>
                  </label>
                  <input
                    type="url"
                    className={inputStyle}
                    placeholder="https://maps.app.goo.gl/..."
                    value={formData.maps_descarga || ''}
                    onChange={e => setFormData({ ...formData, maps_descarga: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelStyle}>
                    Contacto / Teléfono <span className="font-normal text-slate-400">(Opcional)</span>
                  </label>
                  <input
                    type="text"
                    className={inputStyle}
                    placeholder="Nombre y teléfono de entrega..."
                    value={formData.contacto_descarga || ''}
                    onChange={e => setFormData({ ...formData, contacto_descarga: e.target.value })}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setFormData(EMPTY_FORM);
                }}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-sm transition"
              >
                Cancelar edición
              </button>
            )}
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-violet-700 hover:bg-violet-800 text-white font-bold rounded-lg shadow-md text-sm transition active:scale-95 disabled:opacity-60"
            >
              {isSaving ? <Loader className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>{editingId ? 'Guardar Cambios' : 'Guardar Cliente / Dirección'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Catálogo Registrado + Importar / Exportar Excel */}
      <div className="bg-white rounded-xl shadow-md border border-gray-200 overflow-hidden">
        <div className="p-4 border-b border-gray-200 bg-slate-50 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h4 className="font-black text-slate-900 text-base flex items-center gap-2">
              <Building2 className="h-5 w-5 text-violet-700" />
              <span>Catálogo de Clientes y Direcciones ({filteredClients.length})</span>
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              {uniqueClientNames.length} cliente(s) único(s) · {uniqueProjects.length} proyecto(s) · Sincronizado automáticamente con <strong>Nuevo Viaje</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={handleFileImport}
            />
            <button
              type="button"
              disabled={isImporting}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-violet-700 hover:bg-violet-800 text-white text-xs font-black rounded-lg shadow-sm transition active:scale-95 disabled:opacity-60"
              title="Importar archivo Excel (.xlsx, .xls) o CSV con las 6 columnas"
            >
              {isImporting ? <Loader className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              <span>Importar Excel / CSV</span>
            </button>
            <button
              type="button"
              onClick={() => exportClientsCatalogExcel(filteredClients)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black rounded-lg shadow-sm transition active:scale-95"
              title="Exportar registros actuales a Excel (.xlsx)"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>Exportar Excel</span>
            </button>
            <button
              type="button"
              onClick={() => exportClientsTemplateExcel()}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold rounded-lg transition"
              title="Descargar plantilla Excel con las 6 columnas exactas"
            >
              <Download className="h-4 w-4" />
              <span>Plantilla Excel</span>
            </button>
            <button
              type="button"
              disabled={isImporting}
              onClick={handleLoadSampleData}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-xs font-bold rounded-lg transition"
              title="Cargar los 6 registros de prueba (IEPSA y Talleres Gráficos de México)"
            >
              <Sparkles className="h-4 w-4" />
              <span>Cargar Muestra</span>
            </button>
          </div>
        </div>

        {/* Filtros de búsqueda */}
        <div className="p-4 border-b border-gray-100 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar por cliente, proyecto, lugar o dirección de carga/descarga..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm text-slate-900 outline-none focus:ring-2 focus:ring-violet-500 focus:bg-white"
            />
          </div>
          <select
            value={selectedClientFilter}
            onChange={e => setSelectedClientFilter(e.target.value)}
            className="px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-violet-500"
          >
            <option value="ALL">Todos los clientes ({uniqueClientNames.length})</option>
            {uniqueClientNames.map(name => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>

        {/* Tabla del catálogo */}
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-slate-100">
              <tr>
                <th className="px-4 py-3 text-left text-[11px] font-black text-slate-600 uppercase">Cliente / Proyecto</th>
                <th className="px-4 py-3 text-left text-[11px] font-black text-slate-600 uppercase">Lugar y Dirección de Carga</th>
                <th className="px-4 py-3 text-left text-[11px] font-black text-slate-600 uppercase">Lugar y Dirección de Descarga</th>
                <th className="px-4 py-3 text-right text-[11px] font-black text-slate-600 uppercase">Acciones</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-100">
              {filteredClients.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-6 py-12 text-center text-slate-400">
                    <Building2 className="h-10 w-10 mx-auto text-slate-300 mb-2" />
                    <p className="font-bold text-slate-600">No hay registros de clientes que coincidan</p>
                    <p className="text-xs mt-1">
                      Registra un cliente arriba, importa un archivo Excel/CSV o haz clic en <strong>Cargar Muestra</strong>.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredClients.map(row => (
                  <tr key={row.id} className="hover:bg-slate-50 transition-colors align-top">
                    <td className="px-4 py-3.5">
                      <div className="font-black text-slate-900">{row.cliente}</div>
                      {row.proyecto && (
                        <div className="text-xs font-bold text-violet-700 mt-0.5">{row.proyecto}</div>
                      )}
                    </td>
                    <td className="px-4 py-3.5 max-w-xs">
                      <div className="font-bold text-slate-800">{row.lugar_carga || '—'}</div>
                      <div className="text-xs text-slate-600 mt-0.5 leading-snug">{row.direccion_carga || 'Sin dirección'}</div>
                    </td>
                    <td className="px-4 py-3.5 max-w-sm">
                      <div className="font-bold text-slate-800">{row.lugar_descarga || '—'}</div>
                      <div className="text-xs text-slate-600 mt-0.5 leading-snug">{row.direccion_descarga || 'Sin dirección'}</div>
                      {row.contacto_descarga && (
                        <div className="text-[11px] text-emerald-700 font-semibold mt-1">
                          Contacto: {row.contacto_descarga}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDuplicateForNewDestination(row)}
                          className="p-2 bg-violet-50 text-violet-700 hover:bg-violet-100 rounded-lg transition-colors"
                          title="Agregar otro destino para este mismo cliente y carga"
                        >
                          <Copy className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEditRow(row)}
                          className="p-2 bg-blue-50 text-blue-600 hover:bg-blue-100 rounded-lg transition-colors"
                          title="Editar registro"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`¿Eliminar la ruta "${row.cliente} → ${row.lugar_descarga || row.lugar_carga}"?`)) {
                              onDeleteClient(row.id);
                            }
                          }}
                          className="p-2 bg-red-50 text-red-600 hover:bg-red-100 rounded-lg transition-colors"
                          title="Eliminar registro"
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
  );
};
