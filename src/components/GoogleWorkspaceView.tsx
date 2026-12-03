import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Folder,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  File as FileIcon,
  Upload,
  FolderPlus,
  RefreshCw,
  Search,
  ExternalLink,
  Trash2,
  Edit3,
  Download,
  ChevronRight,
  Plus,
  CheckCircle2,
  AlertTriangle,
  X,
  HardDrive,
  Table2,
  DatabaseBackup,
  ArrowUpDown,
  LogOut,
  Save,
  Layers,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useApp } from '../contexts/AppContext';
import { GoogleSignInButton } from './GoogleSignInButton';
import {
  DriveFile,
  DRIVE_MIME_FOLDER,
  DRIVE_MIME_SHEET,
  DRIVE_MIME_DOC,
  SpreadsheetMetadata,
  SheetCreateTabInput,
  WorkspaceAuthError,
  listDriveFiles,
  createDriveFolder,
  uploadFileToDrive,
  renameDriveFile,
  trashDriveFile,
  deleteDriveFilePermanently,
  downloadDriveFile,
  getSpreadsheetMetadata,
  getSheetValues,
  updateSheetValues,
  clearSheetValues,
  appendSheetRows,
  createFormattedSpreadsheet,
  extractSpreadsheetIdFromInput,
} from '../lib/googleWorkspace';

type WorkspaceSection = 'sheets' | 'drive';
type DatasetKey = 'frentes' | 'productivity' | 'schedules' | 'employees' | 'equipments' | 'financial';

interface ConfirmDialogState {
  isOpen: boolean;
  title: string;
  description: string;
  details?: string[];
  confirmLabel: string;
  variant: 'danger' | 'warning' | 'info';
  onConfirm: () => Promise<void> | void;
}

function columnNumberToLetter(colIdxZeroBased: number): string {
  let n = colIdxZeroBased + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function formatBytes(bytesStr?: string): string {
  if (!bytesStr) return '-';
  const bytes = Number(bytesStr);
  if (Number.isNaN(bytes) || bytes <= 0) return '-';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export const GoogleWorkspaceView: React.FC = () => {
  const {
    currentUser,
    isAdmin,
    hasWorkspaceAuth,
    workspaceTokenVersion,
    connectGoogleWorkspace,
    invalidateWorkspaceToken,
  } = useAuth();

  const {
    works,
    frentes,
    employees,
    equipments,
    schedules,
    productivityLogs,
    financialEntries,
    frenteStatsList,
    createWork,
    createEmployee,
    createProductivityLog,
  } = useApp();

  const [section, setSection] = useState<WorkspaceSection>('sheets');
  const [authLoading, setAuthLoading] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string; linkUrl?: string; linkLabel?: string } | null>(null);

  // Confirm Dialog
  const [confirmState, setConfirmState] = useState<ConfirmDialogState>({
    isOpen: false,
    title: '',
    description: '',
    confirmLabel: 'Confirmar',
    variant: 'warning',
    onConfirm: () => {},
  });
  const [confirmBusy, setConfirmBusy] = useState(false);

  // --- Drive State ---
  const [driveFiles, setDriveFiles] = useState<DriveFile[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [folderStack, setFolderStack] = useState<Array<{ id: string; name: string }>>([
    { id: 'root', name: 'Meu Drive' },
  ]);
  const [driveSearch, setDriveSearch] = useState('');
  const [driveTypeFilter, setDriveTypeFilter] = useState<'all' | 'folders' | 'spreadsheets' | 'pdfs' | 'images'>('all');
  const [newFolderModalOpen, setNewFolderModalOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<{ file: DriveFile; nextName: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // --- Sheets State ---
  const [driveSpreadsheets, setDriveSpreadsheets] = useState<DriveFile[]>([]);
  const [spreadsheetInput, setSpreadsheetInput] = useState('');
  const [activeSheetMeta, setActiveSheetMeta] = useState<SpreadsheetMetadata | null>(null);
  const [activeTabTitle, setActiveTabTitle] = useState<string>('');
  const [sheetRows, setSheetRows] = useState<string[][]>([]);
  const [sheetsLoading, setSheetsLoading] = useState(false);
  const [sheetSearch, setSheetSearch] = useState('');

  // Export New Spreadsheet Form
  const [exportTitle, setExportTitle] = useState(
    () => `Nivelar Obras - Relatório ${new Date().toLocaleDateString('pt-BR')}`
  );
  const [selectedExportTabs, setSelectedExportTabs] = useState<Record<DatasetKey, boolean>>({
    frentes: true,
    productivity: true,
    schedules: true,
    employees: true,
    equipments: true,
    financial: true,
  });
  const [exportingSheet, setExportingSheet] = useState(false);

  // Sync / Overwrite Existing Tab
  const [syncDataset, setSyncDataset] = useState<DatasetKey>('frentes');

  // Edit Cell / Append Row
  const [editingCell, setEditingCell] = useState<{ rowIdx: number; colIdx: number; value: string } | null>(null);
  const [newRowText, setNewRowText] = useState('');

  // Import from Sheet into App
  const [importTarget, setImportTarget] = useState<'works' | 'employees' | 'productivity'>('works');
  const [selectedImportWorkId, setSelectedImportWorkId] = useState<string>('');
  const [selectedImportFrenteId, setSelectedImportFrenteId] = useState<string>('');

  const currentFolder = folderStack[folderStack.length - 1];

  const handleApiError = useCallback(
    (err: unknown, fallbackMsg: string) => {
      if (err instanceof WorkspaceAuthError) {
        invalidateWorkspaceToken();
        setBanner({ type: 'info', text: err.message });
        return;
      }
      const msg = err instanceof Error ? err.message : fallbackMsg;
      setBanner({ type: 'error', text: msg });
    },
    [invalidateWorkspaceToken]
  );

  // Build datasets from Nivelar Obras live state
  const buildDatasetTable = useCallback(
    (key: DatasetKey): SheetCreateTabInput => {
      switch (key) {
        case 'frentes':
          return {
            title: 'Obras e Frentes',
            headers: [
              'Obra',
              'Frente',
              'Área Total (m²)',
              'Executado (m²)',
              'Restante (m²)',
              'Progresso (%)',
              'Meta (m²/dia)',
              'Ritmo Real (m²/dia)',
              'Prazo Original',
              'Previsão Recalculada',
              'Status',
            ],
            rows: frenteStatsList.map((s) => [
              s.work?.name || 'Sem obra',
              s.frente.name,
              s.frente.areaM2,
              s.totalExecutedM2,
              s.remainingM2,
              `${s.completionPercent}%`,
              s.frente.targetProductivityM2PerDay,
              s.avgProductivityM2PerDay,
              s.originalEndDate,
              s.estimatedCompletionDate || '-',
              s.isDelayed ? `Atraso +${s.delayDays}d` : s.isBehindRhythm ? 'Abaixo da meta' : 'No prazo',
            ]),
          };

        case 'productivity':
          return {
            title: 'Apontamentos',
            headers: ['Data', 'Obra', 'Frente', 'm² Executados', 'Equipe Presente', 'Observações'],
            rows: productivityLogs.map((log) => {
              const w = works.find((item) => item.id === log.workId);
              const f = frentes.find((item) => item.id === log.frenteId);
              const empNames = log.presentEmployeeIds
                .map((id) => employees.find((e) => e.id === id)?.name)
                .filter(Boolean)
                .join(', ');
              return [
                log.date,
                w?.name || '-',
                f?.name || '-',
                log.m2Executed,
                empNames || `${log.presentEmployeeIds.length} colaborador(es)`,
                log.notes || '',
              ];
            }),
          };

        case 'schedules':
          return {
            title: 'Programação',
            headers: [
              'Data',
              'Obra',
              'Frente',
              'Atividade',
              'Bombeamento',
              'Fornecedor/Bomba',
              'Responsável Custo',
              'Custo (R$)',
              'Equipe Escalada',
            ],
            rows: schedules.map((sch) => {
              const w = works.find((item) => item.id === sch.workId);
              const f = frentes.find((item) => item.id === sch.frenteId);
              const empNames = sch.assignedEmployeeIds
                .map((id) => employees.find((e) => e.id === id)?.name)
                .filter(Boolean)
                .join(', ');
              const eqName =
                equipments.find((eq) => eq.id === sch.pumpingEquipmentId)?.name ||
                sch.pumpingSupplier ||
                '-';
              return [
                sch.date,
                w?.name || '-',
                f?.name || '-',
                sch.activity,
                sch.pumpingEquipmentType || 'nenhum',
                eqName,
                sch.pumpingCostResponsibility || '-',
                sch.pumpingCost ?? 0,
                empNames,
              ];
            }),
          };

        case 'employees':
          return {
            title: 'Equipe',
            headers: ['Nome', 'Cargo', 'Telefone', 'Admissão', 'Status', 'E-mail Acesso'],
            rows: employees.map((emp) => [
              emp.name,
              emp.role,
              emp.phone || '',
              emp.hireDate || '',
              emp.status,
              emp.accessEmail || '',
            ]),
          };

        case 'equipments':
          return {
            title: 'Equipamentos',
            headers: ['Código', 'Nome', 'Categoria', 'Propriedade', 'Status', 'Locadora/Fornecedor', 'Diária (R$)'],
            rows: equipments.map((eq) => [
              eq.code || '-',
              eq.name,
              eq.category,
              eq.ownership,
              eq.status,
              eq.supplierOrRentalCompany || '-',
              eq.rentalDailyCost ?? 0,
            ]),
          };

        case 'financial':
          return {
            title: 'Financeiro',
            headers: ['Tipo', 'Obra', 'Categoria', 'Descrição', 'Cliente/Fornecedor', 'Valor (R$)', 'Vencimento', 'Pagamento', 'Status'],
            rows: financialEntries.map((fin) => {
              const w = works.find((item) => item.id === fin.workId);
              return [
                fin.type === 'receber' ? 'A Receber' : 'A Pagar',
                w?.name || 'Geral',
                fin.category,
                fin.description,
                fin.partyName || '-',
                fin.amount,
                fin.dueDate,
                fin.paymentDate || '-',
                fin.status,
              ];
            }),
          };
      }
    },
    [frenteStatsList, productivityLogs, works, frentes, employees, schedules, equipments, financialEntries]
  );

  // Load Drive Files
  const loadDriveFiles = useCallback(async () => {
    if (!hasWorkspaceAuth) return;
    setDriveLoading(true);
    try {
      const res = await listDriveFiles({
        folderId: currentFolder.id,
        searchQuery: driveSearch,
        mimeTypeFilter: driveTypeFilter,
        pageSize: 60,
      });
      setDriveFiles(res.files || []);
    } catch (err) {
      handleApiError(err, 'Erro ao carregar arquivos do Google Drive.');
    } finally {
      setDriveLoading(false);
    }
  }, [hasWorkspaceAuth, currentFolder.id, driveSearch, driveTypeFilter, handleApiError]);

  // Load list of Spreadsheets from Drive for quick pick
  const loadDriveSpreadsheets = useCallback(async () => {
    if (!hasWorkspaceAuth) return;
    try {
      const res = await listDriveFiles({
        mimeTypeFilter: 'spreadsheets',
        pageSize: 30,
      });
      setDriveSpreadsheets(res.files || []);
    } catch (err) {
      handleApiError(err, 'Erro ao listar planilhas do Google Drive.');
    }
  }, [hasWorkspaceAuth, handleApiError]);

  useEffect(() => {
    if (hasWorkspaceAuth) {
      loadDriveFiles();
      loadDriveSpreadsheets();
    }
  }, [hasWorkspaceAuth, workspaceTokenVersion, loadDriveFiles, loadDriveSpreadsheets]);

  const handleConnectGoogle = async () => {
    setAuthLoading(true);
    setBanner(null);
    try {
      await connectGoogleWorkspace();
      setBanner({
        type: 'success',
        text: 'Google Drive e Google Sheets conectados com sucesso!',
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Falha ao autorizar Google Workspace.';
      setBanner({ type: 'error', text: msg });
    } finally {
      setAuthLoading(false);
    }
  };

  // --- Sheets Actions ---
  const openSpreadsheetById = async (rawIdOrUrl: string, preferredTab?: string) => {
    const id = extractSpreadsheetIdFromInput(rawIdOrUrl);
    if (!id) return;

    setSheetsLoading(true);
    setBanner(null);
    setEditingCell(null);
    try {
      const meta = await getSpreadsheetMetadata(id);
      setActiveSheetMeta(meta);
      setSpreadsheetInput(id);

      const firstTab = preferredTab && meta.sheets.some((s) => s.title === preferredTab)
        ? preferredTab
        : meta.sheets[0]?.title || '';

      setActiveTabTitle(firstTab);
      if (firstTab) {
        const values = await getSheetValues(id, firstTab);
        setSheetRows(values);
      } else {
        setSheetRows([]);
      }
      setSection('sheets');
    } catch (err) {
      handleApiError(err, 'Não foi possível abrir a planilha.');
    } finally {
      setSheetsLoading(false);
    }
  };

  const handleSelectSheetTab = async (tabTitle: string) => {
    if (!activeSheetMeta) return;
    setActiveTabTitle(tabTitle);
    setEditingCell(null);
    setSheetsLoading(true);
    try {
      const values = await getSheetValues(activeSheetMeta.spreadsheetId, tabTitle);
      setSheetRows(values);
    } catch (err) {
      handleApiError(err, 'Erro ao ler dados da aba selecionada.');
    } finally {
      setSheetsLoading(false);
    }
  };

  const handleExportToNewSpreadsheet = async () => {
    const keys: DatasetKey[] = ['frentes', 'productivity', 'schedules', 'employees', 'equipments'];
    if (isAdmin) keys.push('financial');

    const chosenKeys = keys.filter((k) => selectedExportTabs[k]);
    if (chosenKeys.length === 0) {
      setBanner({ type: 'error', text: 'Selecione pelo menos uma aba para exportar.' });
      return;
    }

    setExportingSheet(true);
    setBanner(null);
    try {
      const tabs = chosenKeys.map((k) => buildDatasetTable(k));
      const created = await createFormattedSpreadsheet(
        exportTitle.trim() || `Nivelar Obras - ${new Date().toLocaleDateString('pt-BR')}`,
        tabs,
        currentFolder.id !== 'root' ? currentFolder.id : undefined
      );

      setBanner({
        type: 'success',
        text: `Planilha "${created.title}" criada com ${tabs.length} aba(s) no Google Sheets!`,
        linkUrl: created.spreadsheetUrl,
        linkLabel: 'Abrir no Google Sheets',
      });

      await loadDriveSpreadsheets();
      await loadDriveFiles();
      await openSpreadsheetById(created.spreadsheetId, tabs[0]?.title);
    } catch (err) {
      handleApiError(err, 'Erro ao criar planilha no Google Sheets.');
    } finally {
      setExportingSheet(false);
    }
  };

  const requestSyncDatasetToSheetTab = () => {
    if (!activeSheetMeta || !activeTabTitle) return;
    if (syncDataset === 'financial' && !isAdmin) return;

    const dataset = buildDatasetTable(syncDataset);
    const totalRows = dataset.rows.length + 1;

    setConfirmState({
      isOpen: true,
      title: 'Sobrescrever Aba da Planilha?',
      description: `Você está prestes a limpar e gravar ${totalRows} linha(s) na aba "${activeTabTitle}" da planilha "${activeSheetMeta.title}".`,
      details: [
        `Planilha: ${activeSheetMeta.title}`,
        `Aba de destino: ${activeTabTitle}`,
        `Conjunto de dados: ${dataset.title} (${dataset.rows.length} registros)`,
        'Os dados atuais desta aba serão substituídos.',
      ],
      confirmLabel: 'Sobrescrever Aba',
      variant: 'warning',
      onConfirm: async () => {
        setSheetsLoading(true);
        try {
          await clearSheetValues(activeSheetMeta.spreadsheetId, activeTabTitle);
          await updateSheetValues(activeSheetMeta.spreadsheetId, activeTabTitle, 'A1', [
            dataset.headers,
            ...dataset.rows,
          ]);
          const refreshed = await getSheetValues(activeSheetMeta.spreadsheetId, activeTabTitle);
          setSheetRows(refreshed);
          setBanner({
            type: 'success',
            text: `Aba "${activeTabTitle}" atualizada com ${dataset.rows.length} registro(s).`,
            linkUrl: activeSheetMeta.spreadsheetUrl,
            linkLabel: 'Abrir Planilha',
          });
        } catch (err) {
          handleApiError(err, 'Falha ao atualizar aba no Google Sheets.');
        } finally {
          setSheetsLoading(false);
        }
      },
    });
  };

  const requestSaveCellEdit = () => {
    if (!activeSheetMeta || !activeTabTitle || !editingCell) return;
    const colLetter = columnNumberToLetter(editingCell.colIdx);
    const cellRef = `${colLetter}${editingCell.rowIdx + 1}`;
    const prevValue = sheetRows[editingCell.rowIdx]?.[editingCell.colIdx] ?? '';

    setConfirmState({
      isOpen: true,
      title: `Atualizar Célula ${cellRef}?`,
      description: `Deseja alterar o valor da célula ${cellRef} na aba "${activeTabTitle}" de "${activeSheetMeta.title}"?`,
      details: [
        `Valor atual: ${prevValue || '(vazio)'}`,
        `Novo valor: ${editingCell.value || '(vazio)'}`,
      ],
      confirmLabel: 'Salvar Célula',
      variant: 'info',
      onConfirm: async () => {
        setSheetsLoading(true);
        try {
          await updateSheetValues(activeSheetMeta.spreadsheetId, activeTabTitle, cellRef, [[editingCell.value]]);
          const updated = await getSheetValues(activeSheetMeta.spreadsheetId, activeTabTitle);
          setSheetRows(updated);
          setEditingCell(null);
          setBanner({ type: 'success', text: `Célula ${cellRef} atualizada no Google Sheets.` });
        } catch (err) {
          handleApiError(err, 'Erro ao atualizar célula.');
        } finally {
          setSheetsLoading(false);
        }
      },
    });
  };

  const requestAppendRow = () => {
    if (!activeSheetMeta || !activeTabTitle || !newRowText.trim()) return;
    const cells = newRowText.split(';').map((c) => c.trim());

    setConfirmState({
      isOpen: true,
      title: 'Adicionar Linha à Planilha?',
      description: `Deseja inserir 1 nova linha ao final da aba "${activeTabTitle}" em "${activeSheetMeta.title}"?`,
      details: [`Colunas detectadas (${cells.length}): ${cells.join(' | ')}`],
      confirmLabel: 'Inserir Linha',
      variant: 'info',
      onConfirm: async () => {
        setSheetsLoading(true);
        try {
          await appendSheetRows(activeSheetMeta.spreadsheetId, activeTabTitle, [cells]);
          const updated = await getSheetValues(activeSheetMeta.spreadsheetId, activeTabTitle);
          setSheetRows(updated);
          setNewRowText('');
          setBanner({ type: 'success', text: 'Nova linha adicionada à planilha.' });
        } catch (err) {
          handleApiError(err, 'Erro ao adicionar linha.');
        } finally {
          setSheetsLoading(false);
        }
      },
    });
  };

  // Import parsed rows from opened Google Sheet tab into Firestore
  const handleImportFromSheet = async () => {
    if (sheetRows.length < 2) {
      setBanner({ type: 'error', text: 'A aba precisa ter cabeçalho e ao menos 1 linha de dados.' });
      return;
    }

    const headers = sheetRows[0].map((h) => h.toLowerCase().trim());
    const dataRows = sheetRows.slice(1).filter((r) => r.some((cell) => cell && cell.trim() !== ''));

    if (dataRows.length === 0) {
      setBanner({ type: 'error', text: 'Nenhuma linha preenchida encontrada para importar.' });
      return;
    }

    if (importTarget === 'works' && !isAdmin) {
      setBanner({ type: 'error', text: 'Apenas administradores podem importar novas obras.' });
      return;
    }
    if (importTarget === 'employees' && !isAdmin) {
      setBanner({ type: 'error', text: 'Apenas administradores podem importar funcionários.' });
      return;
    }

    setSheetsLoading(true);
    try {
      let importedCount = 0;

      if (importTarget === 'works') {
        const idxName = headers.findIndex((h) => h.includes('obra') || h.includes('nome'));
        const idxClient = headers.findIndex((h) => h.includes('cliente'));
        const idxAddress = headers.findIndex((h) => h.includes('endere'));
        const idxArea = headers.findIndex((h) => h.includes('área') || h.includes('area') || h.includes('m2') || h.includes('m²'));
        const idxValue = headers.findIndex((h) => h.includes('valor') || h.includes('contrat'));

        const todayStr = new Date().toISOString().split('T')[0];
        const plus30 = new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0];

        for (const row of dataRows) {
          const name = (idxName >= 0 ? row[idxName] : row[0])?.trim();
          if (!name) continue;
          const areaRaw = idxArea >= 0 ? row[idxArea] : row[2];
          const valRaw = idxValue >= 0 ? row[idxValue] : row[3];

          await createWork({
            name,
            clientName: (idxClient >= 0 ? row[idxClient] : row[1])?.trim() || 'Cliente Importado',
            clientPhone: '',
            clientEmail: '',
            address: (idxAddress >= 0 ? row[idxAddress] : '')?.trim() || 'Endereço a definir',
            totalAreaM2: Number(String(areaRaw || '1000').replace(/[^\d.,]/g, '').replace(',', '.')) || 1000,
            contractValue: Number(String(valRaw || '0').replace(/[^\d.,]/g, '').replace(',', '.')) || 0,
            startDate: todayStr,
            endDate: plus30,
            status: 'em_andamento',
            notes: `Importado via Google Sheets (${activeSheetMeta?.title || ''})`,
          });
          importedCount++;
        }
      } else if (importTarget === 'employees') {
        const idxName = headers.findIndex((h) => h.includes('nome'));
        const idxRole = headers.findIndex((h) => h.includes('cargo') || h.includes('fun'));
        const idxPhone = headers.findIndex((h) => h.includes('tel') || h.includes('cel'));
        const todayStr = new Date().toISOString().split('T')[0];

        for (const row of dataRows) {
          const name = (idxName >= 0 ? row[idxName] : row[0])?.trim();
          if (!name) continue;
          await createEmployee({
            name,
            role: (idxRole >= 0 ? row[idxRole] : row[1])?.trim() || 'Aplicador',
            phone: (idxPhone >= 0 ? row[idxPhone] : row[2])?.trim() || '',
            hireDate: todayStr,
            status: 'ativo',
            assignedFrenteIds: [],
          });
          importedCount++;
        }
      } else if (importTarget === 'productivity') {
        const targetFrente = frentes.find((f) => f.id === selectedImportFrenteId);
        const targetWorkId = selectedImportWorkId || targetFrente?.workId || works[0]?.id;
        const targetFrenteId = selectedImportFrenteId || frentes.find((f) => f.workId === targetWorkId)?.id;

        if (!targetWorkId || !targetFrenteId) {
          setBanner({ type: 'error', text: 'Selecione uma Obra e Frente de destino para importar apontamentos.' });
          setSheetsLoading(false);
          return;
        }

        const idxDate = headers.findIndex((h) => h.includes('data'));
        const idxM2 = headers.findIndex((h) => h.includes('m2') || h.includes('m²') || h.includes('exec'));
        const idxNotes = headers.findIndex((h) => h.includes('obs') || h.includes('nota'));
        const todayStr = new Date().toISOString().split('T')[0];

        for (const row of dataRows) {
          const m2Raw = idxM2 >= 0 ? row[idxM2] : row[1];
          const m2 = Number(String(m2Raw || '0').replace(/[^\d.,]/g, '').replace(',', '.'));
          if (!m2 || m2 <= 0) continue;

          const rawDate = (idxDate >= 0 ? row[idxDate] : row[0])?.trim() || todayStr;
          const isoDate = /^\d{2}\/\d{2}\/\d{4}$/.test(rawDate)
            ? rawDate.split('/').reverse().join('-')
            : /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
            ? rawDate
            : todayStr;

          await createProductivityLog({
            workId: targetWorkId,
            frenteId: targetFrenteId,
            date: isoDate,
            m2Executed: m2,
            presentEmployeeIds: [],
            notes: (idxNotes >= 0 ? row[idxNotes] : '')?.trim() || `Importado da planilha ${activeSheetMeta?.title || ''}`,
          });
          importedCount++;
        }
      }

      setBanner({
        type: 'success',
        text: `${importedCount} registro(s) importado(s) do Google Sheets para o Nivelar Obras!`,
      });
    } catch (err) {
      handleApiError(err, 'Erro ao importar registros da planilha.');
    } finally {
      setSheetsLoading(false);
    }
  };

  // --- Drive Actions ---
  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setDriveLoading(true);
    try {
      await createDriveFolder(newFolderName.trim(), currentFolder.id);
      setNewFolderName('');
      setNewFolderModalOpen(false);
      setBanner({ type: 'success', text: `Pasta "${newFolderName.trim()}" criada no Google Drive.` });
      await loadDriveFiles();
    } catch (err) {
      handleApiError(err, 'Erro ao criar pasta no Drive.');
    } finally {
      setDriveLoading(false);
    }
  };

  const handleFileUploadChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setDriveLoading(true);
    try {
      const uploaded = await uploadFileToDrive({
        file,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        parentId: currentFolder.id,
      });
      setBanner({
        type: 'success',
        text: `Arquivo "${uploaded.name}" enviado para "${currentFolder.name}"!`,
        linkUrl: uploaded.webViewLink,
        linkLabel: 'Ver no Drive',
      });
      await loadDriveFiles();
    } catch (err) {
      handleApiError(err, 'Erro ao enviar arquivo para o Google Drive.');
    } finally {
      setDriveLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleBackupJsonToDrive = async () => {
    setDriveLoading(true);
    try {
      const payload = {
        exportedAt: new Date().toISOString(),
        app: 'Nivelar Obras',
        works,
        frentes,
        employees,
        equipments,
        schedules,
        productivityLogs,
        ...(isAdmin ? { financialEntries } : {}),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const dateTag = new Date().toISOString().split('T')[0];
      const uploaded = await uploadFileToDrive({
        file: blob,
        fileName: `nivelar-obras-backup-${dateTag}.json`,
        mimeType: 'application/json',
        parentId: currentFolder.id,
      });
      setBanner({
        type: 'success',
        text: `Backup "${uploaded.name}" salvo em "${currentFolder.name}"!`,
        linkUrl: uploaded.webViewLink,
        linkLabel: 'Abrir no Drive',
      });
      await loadDriveFiles();
    } catch (err) {
      handleApiError(err, 'Erro ao salvar backup no Google Drive.');
    } finally {
      setDriveLoading(false);
    }
  };

  const requestRenameFile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameTarget.nextName.trim()) return;
    const { file, nextName } = renameTarget;

    setConfirmState({
      isOpen: true,
      title: 'Renomear Arquivo no Drive?',
      description: `Confirmar a alteração do nome de "${file.name}" para "${nextName.trim()}"?`,
      confirmLabel: 'Renomear',
      variant: 'info',
      onConfirm: async () => {
        setDriveLoading(true);
        try {
          await renameDriveFile(file.id, nextName.trim());
          setRenameTarget(null);
          setBanner({ type: 'success', text: `Arquivo renomeado para "${nextName.trim()}".` });
          await loadDriveFiles();
          await loadDriveSpreadsheets();
        } catch (err) {
          handleApiError(err, 'Erro ao renomear arquivo.');
        } finally {
          setDriveLoading(false);
        }
      },
    });
  };

  const requestTrashFile = (file: DriveFile) => {
    setConfirmState({
      isOpen: true,
      title: 'Mover para a Lixeira?',
      description: `Deseja mover "${file.name}" para a lixeira do Google Drive?`,
      details: [`Tipo: ${file.mimeType === DRIVE_MIME_FOLDER ? 'Pasta' : 'Arquivo'}`, 'Você poderá restaurar depois pela lixeira do Google Drive.'],
      confirmLabel: 'Mover para Lixeira',
      variant: 'warning',
      onConfirm: async () => {
        setDriveLoading(true);
        try {
          await trashDriveFile(file.id);
          setBanner({ type: 'success', text: `"${file.name}" movido para a lixeira.` });
          await loadDriveFiles();
          await loadDriveSpreadsheets();
        } catch (err) {
          handleApiError(err, 'Erro ao mover arquivo para a lixeira.');
        } finally {
          setDriveLoading(false);
        }
      },
    });
  };

  const requestDeletePermanentFile = (file: DriveFile) => {
    setConfirmState({
      isOpen: true,
      title: 'Excluir Permanentemente?',
      description: `Atenção: "${file.name}" será excluído permanentemente do seu Google Drive sem passar pela lixeira.`,
      details: ['Esta ação não pode ser desfeita.'],
      confirmLabel: 'Excluir Definitivamente',
      variant: 'danger',
      onConfirm: async () => {
        setDriveLoading(true);
        try {
          await deleteDriveFilePermanently(file.id);
          setBanner({ type: 'success', text: `"${file.name}" excluído permanentemente.` });
          await loadDriveFiles();
          await loadDriveSpreadsheets();
        } catch (err) {
          handleApiError(err, 'Erro ao excluir arquivo permanentemente.');
        } finally {
          setDriveLoading(false);
        }
      },
    });
  };

  const handleDownloadFile = async (file: DriveFile) => {
    setDriveLoading(true);
    try {
      const blob = await downloadDriveFile(file.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      handleApiError(err, 'Erro ao baixar arquivo.');
    } finally {
      setDriveLoading(false);
    }
  };

  // Filtered sheet rows
  const filteredSheetRows = useMemo(() => {
    if (sheetRows.length === 0) return [];
    const [header, ...body] = sheetRows;
    if (!sheetSearch.trim()) return sheetRows;
    const term = sheetSearch.toLowerCase();
    const matched = body.filter((row) => row.some((c) => (c || '').toLowerCase().includes(term)));
    return [header, ...matched];
  }, [sheetRows, sheetSearch]);

  const maxCols = useMemo(() => {
    return Math.max(1, ...filteredSheetRows.map((r) => r.length));
  }, [filteredSheetRows]);

  const renderFileIcon = (mimeType: string) => {
    if (mimeType === DRIVE_MIME_FOLDER) return <Folder className="w-5 h-5 text-amber-400" />;
    if (mimeType === DRIVE_MIME_SHEET) return <FileSpreadsheet className="w-5 h-5 text-emerald-400" />;
    if (mimeType === DRIVE_MIME_DOC || mimeType === 'application/pdf') return <FileText className="w-5 h-5 text-blue-400" />;
    if (mimeType.startsWith('image/')) return <ImageIcon className="w-5 h-5 text-purple-400" />;
    return <FileIcon className="w-5 h-5 text-slate-400" />;
  };

  // --- Auth Gate UI ---
  if (!hasWorkspaceAuth) {
    return (
      <div className="space-y-5 max-w-3xl mx-auto">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-xl text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-500/20 to-orange-500/20 border border-orange-500/30 mb-4">
            <HardDrive className="w-7 h-7 text-orange-400" />
          </div>
          <h2 className="text-xl font-bold text-white mb-2">
            Conectar Google Drive & Google Sheets
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 max-w-xl mx-auto mb-6 leading-relaxed">
            Autorize o acesso à sua conta Google para exportar relatórios operacionais das obras direto para o{' '}
            <strong className="text-slate-200">Google Sheets</strong>, importar planilhas existentes e gerenciar pastas,
            laudos e backups de arquivos no <strong className="text-slate-200">Google Drive</strong>.
          </p>

          {banner && (
            <div
              className={`mb-5 p-3 rounded-xl text-xs flex items-center gap-2 text-left max-w-lg mx-auto ${
                banner.type === 'error'
                  ? 'bg-red-950/70 border border-red-800 text-red-200'
                  : banner.type === 'success'
                  ? 'bg-emerald-950/70 border border-emerald-800 text-emerald-200'
                  : 'bg-amber-950/70 border border-amber-800 text-amber-200'
              }`}
            >
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              <span>{banner.text}</span>
            </div>
          )}

          <GoogleSignInButton
            onClick={handleConnectGoogle}
            disabled={authLoading}
            label={authLoading ? 'Conectando...' : 'Sign in with Google'}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-7 text-left">
            <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="flex items-center gap-2 text-emerald-400 font-bold text-xs mb-1">
                <FileSpreadsheet className="w-4 h-4" />
                <span>Google Sheets Integrado</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Gere planilhas formatadas com frentes, apontamentos diários, programação, equipe, equipamentos e financeiro, ou leia e atualize planilhas existentes.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="flex items-center gap-2 text-blue-400 font-bold text-xs mb-1">
                <HardDrive className="w-4 h-4" />
                <span>Google Drive da Obra</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Navegue em suas pastas, crie diretórios por obra, envie fotos e PDFs e salve backups estruturados com segurança.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <HardDrive className="w-5 h-5 text-orange-500" />
            <span>Google Drive & Planilhas</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Conectado como <span className="text-emerald-400 font-semibold">{currentUser?.email || 'Conta Google'}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Sub-tab switcher */}
          <div className="inline-flex bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setSection('sheets')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                section === 'sheets'
                  ? 'bg-emerald-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>Google Sheets</span>
            </button>
            <button
              type="button"
              onClick={() => setSection('drive')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                section === 'drive'
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Google Drive</span>
            </button>
          </div>

          <button
            type="button"
            onClick={invalidateWorkspaceToken}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs font-semibold transition"
            title="Encerrar sessão do Google Workspace em memória"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Desconectar</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex flex-wrap items-center justify-between gap-3 ${
            banner.type === 'error'
              ? 'bg-red-950/70 border-red-800 text-red-200'
              : banner.type === 'success'
              ? 'bg-emerald-950/70 border-emerald-800 text-emerald-200'
              : 'bg-amber-950/70 border-amber-800 text-amber-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
          <div className="flex items-center gap-2">
            {banner.linkUrl && (
              <a
                href={banner.linkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 font-bold text-white transition"
              >
                <span>{banner.linkLabel || 'Abrir'}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="p-1 rounded-lg hover:bg-white/10"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ==================== GOOGLE SHEETS SECTION ==================== */}
      {section === 'sheets' && (
        <div className="space-y-5">
          {/* Card 1: Create & Export New Google Spreadsheet */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                  <span>Exportar Relatório do Nivelar Obras para Novo Google Sheets</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Cria automaticamente uma planilha formatada na sua conta com os dados em tempo real.
                </p>
              </div>
              {currentFolder.id !== 'root' && (
                <span className="text-[11px] px-2.5 py-1 rounded-lg bg-blue-500/10 border border-blue-500/30 text-blue-300 font-semibold">
                  Destino: {currentFolder.name}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Nome da Nova Planilha
                </label>
                <input
                  type="text"
                  value={exportTitle}
                  onChange={(e) => setExportTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                  placeholder="Ex: Relatório Mensal de Produção"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Abas Incluídas
                </label>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { key: 'frentes', label: `Obras & Frentes (${frenteStatsList.length})` },
                      { key: 'productivity', label: `Apontamentos (${productivityLogs.length})` },
                      { key: 'schedules', label: `Programação (${schedules.length})` },
                      { key: 'employees', label: `Equipe (${employees.length})` },
                      { key: 'equipments', label: `Equipamentos (${equipments.length})` },
                      ...(isAdmin ? [{ key: 'financial' as DatasetKey, label: `Financeiro (${financialEntries.length})` }] : []),
                    ] as Array<{ key: DatasetKey; label: string }>
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() =>
                        setSelectedExportTabs((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                      }
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                        selectedExportTabs[item.key]
                          ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-300'
                          : 'bg-slate-800 border-slate-700 text-slate-400'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleExportToNewSpreadsheet}
                disabled={exportingSheet}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg shadow-emerald-600/20 transition disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>{exportingSheet ? 'Gerando Planilha...' : 'Gerar Planilha no Google Sheets'}</span>
              </button>
            </div>
          </div>

          {/* Card 2: Open, Inspect, Edit, Sync & Import Existing Spreadsheet */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Table2 className="w-4 h-4 text-orange-400" />
                  <span>Abrir, Editar e Importar Planilha Existente</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Escolha uma planilha do seu Google Drive ou cole a URL/ID de um Google Sheets.
                </p>
              </div>
              <button
                type="button"
                onClick={loadDriveSpreadsheets}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs font-semibold transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Atualizar Lista</span>
              </button>
            </div>

            {/* Spreadsheet Picker & Manual URL */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Suas Planilhas no Google Drive
                </label>
                <select
                  value={activeSheetMeta?.spreadsheetId || ''}
                  onChange={(e) => {
                    if (e.target.value) openSpreadsheetById(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
                >
                  <option value="">Selecione uma planilha ({driveSpreadsheets.length})...</option>
                  {driveSpreadsheets.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Ou cole URL / ID da Planilha
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={spreadsheetInput}
                    onChange={(e) => setSpreadsheetInput(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
                  />
                  <button
                    type="button"
                    onClick={() => openSpreadsheetById(spreadsheetInput)}
                    disabled={sheetsLoading || !spreadsheetInput.trim()}
                    className="px-3.5 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition disabled:opacity-50"
                  >
                    Abrir
                  </button>
                </div>
              </div>
            </div>

            {/* Active Spreadsheet Workspace */}
            {activeSheetMeta && (
              <div className="pt-4 border-t border-slate-800 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-bold text-white">{activeSheetMeta.title}</h4>
                      <a
                        href={activeSheetMeta.spreadsheetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:text-emerald-300 font-semibold"
                      >
                        <span>Abrir no Sheets</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {activeSheetMeta.sheets.length} aba(s) encontrada(s) • {sheetRows.length} linha(s) carregada(s)
                    </p>
                  </div>

                  {/* Sheet Tab Selector */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeSheetMeta.sheets.map((tab) => (
                      <button
                        key={tab.sheetId}
                        type="button"
                        onClick={() => handleSelectSheetTab(tab.title)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                          activeTabTitle === tab.title
                            ? 'bg-orange-600 text-white'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {tab.title}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Actions Row: Sync App -> Tab & Import Tab -> App */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {/* Sync App Dataset -> Sheet Tab */}
                  <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                      <ArrowUpDown className="w-3.5 h-3.5 text-orange-400" />
                      <span>Atualizar Aba "{activeTabTitle}" com Dados do App</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={syncDataset}
                        onChange={(e) => setSyncDataset(e.target.value as DatasetKey)}
                        className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white"
                      >
                        <option value="frentes">Obras & Frentes ({frenteStatsList.length})</option>
                        <option value="productivity">Apontamentos ({productivityLogs.length})</option>
                        <option value="schedules">Programação ({schedules.length})</option>
                        <option value="employees">Equipe ({employees.length})</option>
                        <option value="equipments">Equipamentos ({equipments.length})</option>
                        {isAdmin && <option value="financial">Financeiro ({financialEntries.length})</option>}
                      </select>
                      <button
                        type="button"
                        onClick={requestSyncDatasetToSheetTab}
                        disabled={sheetsLoading}
                        className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition disabled:opacity-50"
                      >
                        Sobrescrever Aba
                      </button>
                    </div>
                  </div>

                  {/* Import Sheet Tab -> App */}
                  <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                      <Layers className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Importar Linhas desta Aba para o App</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={importTarget}
                        onChange={(e) => setImportTarget(e.target.value as 'works' | 'employees' | 'productivity')}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white"
                      >
                        {isAdmin && <option value="works">Obras</option>}
                        {isAdmin && <option value="employees">Funcionários</option>}
                        <option value="productivity">Apontamentos Diários</option>
                      </select>

                      {importTarget === 'productivity' && (
                        <>
                          <select
                            value={selectedImportWorkId}
                            onChange={(e) => {
                              setSelectedImportWorkId(e.target.value);
                              setSelectedImportFrenteId('');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white max-w-[140px]"
                          >
                            <option value="">Obra...</option>
                            {works.map((w) => (
                              <option key={w.id} value={w.id}>
                                {w.name}
                              </option>
                            ))}
                          </select>
                          <select
                            value={selectedImportFrenteId}
                            onChange={(e) => setSelectedImportFrenteId(e.target.value)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white max-w-[140px]"
                          >
                            <option value="">Frente...</option>
                            {frentes
                              .filter((f) => !selectedImportWorkId || f.workId === selectedImportWorkId)
                              .map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.name}
                                </option>
                              ))}
                          </select>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={handleImportFromSheet}
                        disabled={sheetsLoading || sheetRows.length < 2}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition disabled:opacity-50"
                      >
                        Importar para o App
                      </button>
                    </div>
                  </div>
                </div>

                {/* Search & Append Row */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[200px] max-w-xs">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={sheetSearch}
                      onChange={(e) => setSheetSearch(e.target.value)}
                      placeholder="Filtrar linhas da aba..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
                    />
                  </div>

                  <div className="flex items-center gap-2 flex-1 min-w-[240px] max-w-md">
                    <input
                      type="text"
                      value={newRowText}
                      onChange={(e) => setNewRowText(e.target.value)}
                      placeholder="Nova linha (separe colunas com ; )"
                      className="flex-1 px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-orange-500"
                    />
                    <button
                      type="button"
                      onClick={requestAppendRow}
                      disabled={sheetsLoading || !newRowText.trim()}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-orange-400 border border-slate-700 text-xs font-bold transition disabled:opacity-50 whitespace-nowrap"
                    >
                      + Linha
                    </button>
                  </div>
                </div>

                {/* Cell Grid */}
                {sheetsLoading ? (
                  <div className="py-10 text-center text-xs text-slate-400">Carregando dados da planilha...</div>
                ) : filteredSheetRows.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400 bg-slate-950/50 rounded-xl border border-dashed border-slate-800">
                    Nenhum dado encontrado nesta aba.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60 max-h-[420px]">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-slate-800 text-slate-200 z-10">
                        <tr>
                          <th className="px-2.5 py-2 border-b border-r border-slate-700 text-[10px] text-slate-400 w-10 text-center">
                            #
                          </th>
                          {Array.from({ length: maxCols }).map((_, cIdx) => (
                            <th
                              key={cIdx}
                              className="px-3 py-2 border-b border-r border-slate-700 font-bold whitespace-nowrap"
                            >
                              {filteredSheetRows[0]?.[cIdx] || columnNumberToLetter(cIdx)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredSheetRows.slice(1).map((row, rOffset) => {
                          const realRowIdx = sheetRows.indexOf(row);
                          return (
                            <tr key={rOffset} className="hover:bg-slate-800/40 transition">
                              <td className="px-2.5 py-1.5 border-b border-r border-slate-800 text-[10px] text-slate-500 text-center">
                                {realRowIdx + 1}
                              </td>
                              {Array.from({ length: maxCols }).map((_, cIdx) => {
                                const val = row[cIdx] ?? '';
                                const isEditing =
                                  editingCell?.rowIdx === realRowIdx && editingCell?.colIdx === cIdx;
                                return (
                                  <td
                                    key={cIdx}
                                    onDoubleClick={() =>
                                      setEditingCell({ rowIdx: realRowIdx, colIdx: cIdx, value: val })
                                    }
                                    className="px-3 py-1.5 border-b border-r border-slate-800/80 text-slate-300 max-w-[240px] truncate cursor-pointer"
                                    title="Clique duplo para editar célula"
                                  >
                                    {isEditing ? (
                                      <div className="flex items-center gap-1">
                                        <input
                                          type="text"
                                          autoFocus
                                          value={editingCell.value}
                                          onChange={(e) =>
                                            setEditingCell({ ...editingCell, value: e.target.value })
                                          }
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') requestSaveCellEdit();
                                            if (e.key === 'Escape') setEditingCell(null);
                                          }}
                                          className="w-full min-w-[90px] px-1.5 py-0.5 rounded bg-slate-900 border border-orange-500 text-white text-xs focus:outline-none"
                                        />
                                        <button
                                          type="button"
                                          onClick={requestSaveCellEdit}
                                          className="p-1 text-emerald-400 hover:text-emerald-300"
                                          title="Salvar"
                                        >
                                          <Save className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    ) : (
                                      val
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="text-[11px] text-slate-500">
                  Dica: dê um clique duplo em qualquer célula da tabela para editá-la no Google Sheets (com confirmação prévia).
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== GOOGLE DRIVE SECTION ==================== */}
      {section === 'drive' && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          {/* Drive Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Breadcrumbs */}
            <div className="flex items-center gap-1 flex-wrap text-xs">
              {folderStack.map((folder, idx) => (
                <React.Fragment key={folder.id}>
                  {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-500" />}
                  <button
                    type="button"
                    onClick={() => setFolderStack(folderStack.slice(0, idx + 1))}
                    className={`px-2 py-1 rounded-lg font-semibold transition ${
                      idx === folderStack.length - 1
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {folder.name}
                  </button>
                </React.Fragment>
              ))}
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setNewFolderModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-400 border border-slate-700 text-xs font-bold transition"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Nova Pasta</span>
              </button>

              <input
                ref={fileInputRef}
                type="file"
                onChange={handleFileUploadChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={driveLoading}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Enviar Arquivo</span>
              </button>

              <button
                type="button"
                onClick={handleBackupJsonToDrive}
                disabled={driveLoading}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition disabled:opacity-50"
              >
                <DatabaseBackup className="w-3.5 h-3.5" />
                <span>Backup JSON</span>
              </button>
            </div>
          </div>

          {/* Search & Type Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={driveSearch}
                onChange={(e) => setDriveSearch(e.target.value)}
                placeholder="Buscar no Google Drive..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-blue-500"
              />
            </div>

            <select
              value={driveTypeFilter}
              onChange={(e) => setDriveTypeFilter(e.target.value as typeof driveTypeFilter)}
              className="px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white"
            >
              <option value="all">Todos os Tipos</option>
              <option value="folders">Pastas</option>
              <option value="spreadsheets">Planilhas Google</option>
              <option value="pdfs">PDFs e Docs</option>
              <option value="images">Imagens</option>
            </select>

            <button
              type="button"
              onClick={loadDriveFiles}
              disabled={driveLoading}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition"
              title="Atualizar lista"
            >
              <RefreshCw className={`w-4 h-4 ${driveLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* New Folder Form */}
          {newFolderModalOpen && (
            <form
              onSubmit={handleCreateFolder}
              className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white">Nova Pasta em "{currentFolder.name}"</span>
                <button
                  type="button"
                  onClick={() => setNewFolderModalOpen(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  required
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Ex: Obra - Residencial Reserva dos Ipês"
                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-500"
                />
                <button
                  type="submit"
                  disabled={driveLoading}
                  className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold"
                >
                  Criar Pasta
                </button>
              </div>
              {works.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] text-slate-400">Sugestões:</span>
                  {works.slice(0, 4).map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setNewFolderName(`Obra - ${w.name}`)}
                      className="text-[10px] px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
                    >
                      Obra - {w.name}
                    </button>
                  ))}
                </div>
              )}
            </form>
          )}

          {/* Rename Inline Bar */}
          {renameTarget && (
            <form
              onSubmit={requestRenameFile}
              className="p-3.5 rounded-xl bg-slate-950 border border-blue-800/60 flex flex-wrap items-center gap-2"
            >
              <span className="text-xs font-semibold text-blue-300">Renomear "{renameTarget.file.name}":</span>
              <input
                type="text"
                required
                value={renameTarget.nextName}
                onChange={(e) => setRenameTarget({ ...renameTarget, nextName: e.target.value })}
                className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
              >
                Salvar
              </button>
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs"
              >
                Cancelar
              </button>
            </form>
          )}

          {/* Files List */}
          {driveLoading && driveFiles.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">Carregando arquivos do Google Drive...</div>
          ) : driveFiles.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 bg-slate-950/50 rounded-xl border border-dashed border-slate-800">
              Nenhum arquivo encontrado nesta pasta.
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-slate-950/40 overflow-hidden">
              {driveFiles.map((file) => {
                const isFolder = file.mimeType === DRIVE_MIME_FOLDER;
                const isSheet = file.mimeType === DRIVE_MIME_SHEET;
                const isGoogleNative = file.mimeType.startsWith('application/vnd.google-apps.');

                return (
                  <div
                    key={file.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3 hover:bg-slate-800/40 transition"
                  >
                    <div
                      onClick={() => {
                        if (isFolder) {
                          setDriveSearch('');
                          setFolderStack([...folderStack, { id: file.id, name: file.name }]);
                        } else if (isSheet) {
                          openSpreadsheetById(file.id);
                        }
                      }}
                      className={`flex items-center gap-3 min-w-0 flex-1 ${
                        isFolder || isSheet ? 'cursor-pointer' : ''
                      }`}
                    >
                      <div className="p-2 rounded-xl bg-slate-900 border border-slate-800 flex-shrink-0">
                        {renderFileIcon(file.mimeType)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-semibold text-white truncate">
                          {file.name}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {file.modifiedTime
                            ? new Date(file.modifiedTime).toLocaleString('pt-BR', {
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })
                            : '-'}{' '}
                          {!isGoogleNative && file.size ? `• ${formatBytes(file.size)}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      {isSheet && (
                        <button
                          type="button"
                          onClick={() => openSpreadsheetById(file.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-[11px] font-bold transition"
                        >
                          Abrir no App
                        </button>
                      )}

                      {!isGoogleNative && (
                        <button
                          type="button"
                          onClick={() => handleDownloadFile(file)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
                          title="Baixar arquivo"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                      )}

                      {file.webViewLink && (
                        <a
                          href={file.webViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800 transition"
                          title="Abrir no Google Drive"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      )}

                      <button
                        type="button"
                        onClick={() => setRenameTarget({ file, nextName: file.name })}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-amber-400 hover:bg-slate-800 transition"
                        title="Renomear"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => requestTrashFile(file)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-orange-400 hover:bg-slate-800 transition"
                        title="Mover para lixeira"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>

                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => requestDeletePermanentFile(file)}
                          className="px-2 py-1 rounded-lg text-[10px] font-bold text-red-400 hover:bg-red-950/60 transition"
                          title="Excluir permanentemente"
                        >
                          Excluir
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== MANDATORY CONFIRMATION MODAL ==================== */}
      {confirmState.isOpen && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="p-5 flex items-start gap-3.5">
              <div
                className={`p-2.5 rounded-xl flex-shrink-0 ${
                  confirmState.variant === 'danger'
                    ? 'bg-red-500/20 text-red-400'
                    : confirmState.variant === 'warning'
                    ? 'bg-amber-500/20 text-amber-400'
                    : 'bg-blue-500/20 text-blue-400'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <h3 className="text-base font-bold text-white">{confirmState.title}</h3>
                  <button
                    type="button"
                    onClick={() => !confirmBusy && setConfirmState((s) => ({ ...s, isOpen: false }))}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{confirmState.description}</p>
                {confirmState.details && confirmState.details.length > 0 && (
                  <ul className="mt-2.5 p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1 text-[11px] text-slate-400">
                    {confirmState.details.map((d, idx) => (
                      <li key={idx}>• {d}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-950/70 border-t border-slate-800 flex justify-end gap-2">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmState((s) => ({ ...s, isOpen: false }))}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmState.onConfirm();
                  } finally {
                    setConfirmBusy(false);
                    setConfirmState((s) => ({ ...s, isOpen: false }));
                  }
                }}
                className={`px-4 py-2 rounded-xl text-white text-xs font-bold shadow-lg transition disabled:opacity-50 ${
                  confirmState.variant === 'danger'
                    ? 'bg-red-600 hover:bg-red-500'
                    : confirmState.variant === 'warning'
                    ? 'bg-amber-600 hover:bg-amber-500'
                    : 'bg-blue-600 hover:bg-blue-500'
                }`}
              >
                {confirmBusy ? 'Processando...' : confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
