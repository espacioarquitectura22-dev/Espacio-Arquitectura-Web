export type TimestampLike = {
  seconds?: number;
  nanoseconds?: number;
  toDate?: () => Date;
  toMillis?: () => number;
} | string | number | Date | null | undefined;

export const ROOT_ADMIN_EMAILS = [
  'giovanniangeliturralde@gmail.com',
  'espacioarquitectura22@gmail.com',
] as const;

export const DATABASE_ID_DEFAULT = '(default)';

export const ADMIN_ROLE_IDS = [
  'ADMIN_PRINCIPAL',
  'ADMIN_GENERAL',
  'ADMINISTRADOR',
] as const;

export type NavSectionId =
  | 'dashboard'
  | 'config'
  | 'projects'
  | 'requisitions'
  | 'purchases'
  | 'payables'
  | 'personnel'
  | 'inventory'
  | 'progress'
  | 'tasks'
  | 'directory'
  | 'documents'
  | 'audit'
  | 'reports'
  | 'dropbox';

export const APP_MODULES = [
  { code: 'DASHBOARD', label: 'Inicio', shortLabel: 'Inicio', adminProtected: true },
  { code: 'REQUISICIONES', label: 'Requisiciones', shortLabel: 'Requis.' },
  { code: 'COMPRAS', label: 'Compras', shortLabel: 'Compras' },
  { code: 'PROYECTOS', label: 'Proyectos / Obras', shortLabel: 'Obras' },
  { code: 'MODULOS_HUB', label: 'Centro de Módulos', shortLabel: 'Módulos' },
  { code: 'PENDIENTES', label: 'Pendientes y Tareas', shortLabel: 'Tareas' },
  { code: 'CALENDARIO', label: 'Calendario', shortLabel: 'Agenda' },
  { code: 'PERSONAL', label: 'Personal y Nómina', shortLabel: 'Personal' },
  { code: 'INVENTARIO', label: 'Inventario', shortLabel: 'Equipo' },
  { code: 'AVANCES', label: 'Avances de Obra', shortLabel: 'Avances' },
  { code: 'REPORTES', label: 'Reportes', shortLabel: 'Reportes' },
  { code: 'FINANZAS', label: 'Finanzas y CxP', shortLabel: 'Finanzas' },
  { code: 'CLIENTES', label: 'Clientes', shortLabel: 'Clientes' },
  { code: 'PROVEEDORES', label: 'Proveedores', shortLabel: 'Prov.' },
  { code: 'DOCUMENTOS', label: 'Documentos', shortLabel: 'Docs.' },
  { code: 'NOTIFICACIONES', label: 'Notificaciones', shortLabel: 'Avisos' },
  { code: 'ADMINISTRACION', label: 'Administración', shortLabel: 'Admin', adminProtected: true },
] as const;

export type AppModuleCode = (typeof APP_MODULES)[number]['code'];

export const COMPRAS_DEFAULT_ALLOWED_MODULES: AppModuleCode[] = [
  'DASHBOARD',
  'REQUISICIONES',
  'COMPRAS',
  'NOTIFICACIONES',
];

export interface RolePermissions {
  canRead: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canAuthorize: boolean;
  canCancel: boolean;
  canDownload: boolean;
  canAdmin: boolean;
  canViewPrivateTasks: boolean;
  canViewAmounts: boolean;
}

export interface RoleDoc extends RolePermissions {
  id: string;
  roleId?: string;
  name: string;
  shortTitle: string;
  description: string;
  level: number;
  allowedModules?: string[];
  simpleMode?: boolean | null;
  isSystem?: boolean;
  active?: boolean;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface SystemConfigCompany {
  companyName: string;
  tagline: string;
  hiddenModules: string[];
  moduleLabels: Record<string, string>;
  moduleShortLabels: Record<string, string>;
  dashboardHeadline: string;
  dashboardSubtitle: string;
  customCategories: string[];
  customDepartments: string[];
  offlineSyncEnabled: boolean;
  activePhase: number;
  updatedByUid?: string;
  updatedAt?: TimestampLike;
}

export interface AuthorizedUserDoc {
  id: string;
  email: string;
  fullName: string;
  department: string;
  phone: string;
  roleId: string;
  canViewAmounts: boolean;
  active: boolean;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface TeamContactDoc {
  id: string;
  email: string;
  fullName: string;
  department: string;
  phone: string;
  roleId: string;
  active: boolean;
  visibleToEmails: string[];
  updatedAt?: TimestampLike;
}

export interface AccessRequestDoc {
  id: string;
  email: string;
  fullName: string;
  requestedDepartment?: string;
  requestedRoleId?: string;
  phone?: string;
  reason?: string;
  status: 'PENDIENTE' | 'APROBADA' | 'RECHAZADA';
  reviewedByEmail?: string;
  reviewNotes?: string;
  adminAccessEmails?: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export type ProjectSector = 'HOTELERO' | 'RESIDENCIAL' | 'COMERCIAL';
export type ProjectStatus = 'EN_EJECUCION' | 'PLANEACION' | 'MANTENIMIENTO' | 'CERRADO';

export interface ProjectDoc {
  id: string;
  code: string;
  name: string;
  client: string;
  location: string;
  sector: ProjectSector;
  managerName: string;
  startDate: string;
  estimatedEndDate: string;
  status: ProjectStatus;
  description: string;
  budgetMxn: number;
  spentMxn: number;
  plannedProgress: number;
  realProgress: number;
  coverPhotoBase64?: string;
  dropboxPath?: string;
  memberEmails: string[];
  visibleToEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface DropboxAttachment {
  name: string;
  dropboxPath: string;
  dropboxUrl?: string;
  uploadedAt: string;
  uploadedByEmail: string;
}

export interface BackupMetadataDoc {
  lastBackupAt: string;
  lastBackupPath: string;
  lastBackupByEmail: string;
  trigger?: 'manual' | 'auto';
  totalDocuments: number;
  collectionCounts: Record<string, number>;
  errors?: string[];
  updatedAt?: TimestampLike;
}

export interface ProjectPhotoDoc {
  id: string;
  projectId: string;
  projectCode?: string;
  projectName?: string;
  caption: string;
  category?: string;
  folderPath: string;
  thumbnailBase64?: string;
  dropboxUrl?: string;
  dropboxPath?: string;
  uploadedByEmail: string;
  uploadedByName?: string;
  visibleToEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export type RequisitionCategory =
  | 'Material'
  | 'Herramienta'
  | 'EPP / Seguridad'
  | 'Equipo'
  | 'Servicio'
  | 'Renta';

export type RequisitionStatus =
  | 'BORRADOR'
  | 'PENDIENTE'
  | 'ASIGNADA'
  | 'EN_PROCESO'
  | 'SUMINISTRO_PARCIAL'
  | 'COMPLETADA'
  | 'CANCELADA';

export interface RequisitionItem {
  concept: string;
  unit: string;
  requestedQty: number;
  deliveredQty: number;
  category: RequisitionCategory;
}

export interface RequisitionDoc {
  id: string;
  folio: string;
  projectId: string;
  projectName: string;
  type: string;
  priority: 'ALTA' | 'MEDIA' | 'BAJA' | 'URGENTE';
  status: RequisitionStatus;
  neededDate: string;
  notes: string;
  items: RequisitionItem[];
  requesterUid: string;
  requesterEmail: string;
  requesterName: string;
  primaryResponsibleEmail?: string;
  primaryResponsibleName?: string;
  cancellationReason?: string;
  attachments?: DropboxAttachment[];
  visibleToEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface RequisitionDeliveryDoc {
  id: string;
  deliveryDate: string;
  receivedBy: string;
  supplierName?: string;
  notes: string;
  items: { concept: string; qty: number; unit: string }[];
  createdByEmail: string;
  createdAt?: TimestampLike;
}

export type PaymentMethod =
  | 'Efectivo'
  | 'Tarjeta corporativa'
  | 'Transferencia'
  | 'Crédito'
  | 'Reembolso';

export interface PurchaseDistribution {
  projectId?: string;
  projectName?: string;
  requisitionFolio: string;
  amountMxn: number;
}

export interface PurchaseDoc {
  id: string;
  folio: string;
  purchaseDate: string;
  projectId: string;
  projectName: string;
  supplierName: string;
  concept: string;
  amountMxn: number;
  paymentMethod: PaymentMethod;
  status: 'REGISTRADA' | 'VERIFICADA' | 'CANCELADA';
  invoiceStatus: 'FACTURADA' | 'PENDIENTE_FACTURA' | 'NO_REQUIERE';
  invoiceFolio?: string;
  distributions: PurchaseDistribution[];
  receiptDropboxUrl?: string;
  receiptDropboxPath?: string;
  attachments?: DropboxAttachment[];
  notes?: string;
  cancellationReason?: string;
  createdByEmail?: string;
  visibleToEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface PayablePayment {
  id: string;
  amountMxn: number;
  paymentDate: string;
  method: PaymentMethod;
  reference: string;
  notes?: string;
  registeredByEmail: string;
}

export interface AccountPayableDoc {
  id: string;
  folio: string;
  supplierName: string;
  projectId: string;
  projectName: string;
  concept: string;
  totalAmountMxn: number;
  paidAmountMxn: number;
  dueDate: string;
  status: 'PENDIENTE' | 'PAGO_PARCIAL' | 'VENCIDO' | 'LIQUIDADO' | 'CANCELADA';
  invoiceFolio?: string;
  payments: PayablePayment[];
  attachments?: DropboxAttachment[];
  notes?: string;
  cancellationReason?: string;
  visibleToEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export type PayType = 'Semanal' | 'Quincenal' | 'Por día';
export type ImssStatus = 'Vigente' | 'En trámite' | 'Baja' | 'Sin registrar';

export interface WorkerDoc {
  id: string;
  fullName: string;
  phone: string;
  position: string;
  specialty: string;
  weeklySalaryMxn: number;
  payType: PayType;
  assignedProject: string;
  active: boolean;
  nss?: string;
  imssStatus?: ImssStatus;
  bloodType?: string;
  curp?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  emergencyContactRelation?: string;
  attachments?: DropboxAttachment[];
  visibleToEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export type AttendanceDayStatus =
  | 'DIA_TRABAJADO'
  | 'MEDIO_DIA'
  | 'RETARDO'
  | 'FALTA'
  | 'PERMISO'
  | 'INCAPACIDAD';

export interface AttendanceDayEntry {
  day: 'Lun' | 'Mar' | 'Mie' | 'Jue' | 'Vie' | 'Sab';
  status: AttendanceDayStatus;
  overtimeHours?: number;
  note?: string;
}

export interface AttendanceRecordDoc {
  id: string;
  workerId: string;
  workerName: string;
  position?: string;
  projectName: string;
  weekStart: string;
  weeklyDays: AttendanceDayEntry[];
  daysWorked: number;
  overtimeHours: number;
  lateCount: number;
  notes?: string;
  visibleToEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface LoanHistoryEntry {
  date: string;
  type: 'PRESTAMO' | 'ABONO';
  amountMxn: number;
  notes?: string;
}

export interface PayrollRecordDoc {
  id: string;
  workerId: string;
  workerName: string;
  position?: string;
  specialty?: string;
  projectName: string;
  weekStart: string;
  payType: PayType;
  daysWorked: number;
  baseSalaryMxn: number;
  overtimeHours: number;
  overtimePayMxn: number;
  adjustmentsMxn: number;
  lateDeductionMxn: number;
  previousLoanBalanceMxn: number;
  newLoanThisWeekMxn: number;
  loansDeductionMxn: number;
  otherDeductionsMxn: number;
  discountNotes?: string;
  totalToPayMxn: number;
  status: 'Por autorizar' | 'Autorizada' | 'Pagada';
  loanHistory?: LoanHistoryEntry[];
  attachments?: DropboxAttachment[];
  notes?: string;
  visibleToEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface InventoryItemDoc {
  id: string;
  folio: string;
  name: string;
  quantity: number;
  category: string;
  unit?: string;
  brand?: string;
  model?: string;
  serialNumber?: string;
  location?: string;
  responsible?: string;
  status: 'Disponible' | 'En uso' | 'Mantenimiento' | 'Baja';
  notes?: string;
  visibleToEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export type InventoryMovementType =
  | 'Entrada'
  | 'Salida'
  | 'Traslado a obra'
  | 'Devolución a bodega'
  | 'Mantenimiento'
  | 'Ajuste';

export interface InventoryMovementDoc {
  id: string;
  itemId: string;
  itemFolio: string;
  itemName: string;
  movementType: InventoryMovementType;
  quantity: number;
  origin?: string;
  destination?: string;
  responsible?: string;
  notes?: string;
  createdByEmail: string;
  visibleToEmails: string[];
  createdAt?: TimestampLike;
}

export interface ProgressActivityDoc {
  id: string;
  folio: string;
  projectId: string;
  projectName: string;
  name: string;
  category: string;
  weightPercent: number;
  plannedPercent: number;
  realPercent: number;
  startDate: string;
  endDate: string;
  responsible?: string;
  status: 'PENDIENTE' | 'EN_PROCESO' | 'COMPLETADA';
  visibleToEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface ProgressLogDoc {
  id: string;
  activityId: string;
  activityFolio: string;
  projectId: string;
  projectName: string;
  logDate: string;
  newPercent: number;
  notes: string;
  photoDropboxUrl?: string;
  thumbnailBase64?: string;
  reportedByEmail: string;
  visibleToEmails: string[];
  createdAt?: TimestampLike;
}

export interface TaskDoc {
  id: string;
  folio: string;
  title: string;
  description: string;
  dueDate: string;
  priority: 'ALTA' | 'MEDIA' | 'BAJA';
  status: 'PENDIENTE' | 'EN_PROCESO' | 'COMPLETADA' | 'CANCELADA';
  assignedToEmail?: string;
  assignedToName?: string;
  projectName?: string;
  privateAdminOnly: boolean;
  adminAccessEmails?: string[];
  visibleToEmails: string[];
  createdByEmail: string;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface NotificationDoc {
  id: string;
  title: string;
  message: string;
  targetModule: string;
  priority: 'ALTA' | 'NORMAL';
  allowedRoleCodes: string[];
  visibleToEmails: string[];
  createdByEmail: string;
  createdAt?: TimestampLike;
}

export interface ClientDoc {
  id: string;
  name: string;
  company?: string;
  email?: string;
  phone?: string;
  rfc?: string;
  address?: string;
  notes?: string;
  attachments?: DropboxAttachment[];
  adminAccessEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface SupplierDoc {
  id: string;
  name: string;
  specialty: string;
  contactName?: string;
  phone?: string;
  email?: string;
  rfc?: string;
  creditDays?: number;
  paymentTerms?: string;
  notes?: string;
  attachments?: DropboxAttachment[];
  visibleToEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export type DocumentCategory =
  | 'PLANOS'
  | 'CONTRATOS'
  | 'PRESUPUESTOS'
  | 'FACTURAS'
  | 'COMPROBANTES'
  | 'REPORTES'
  | 'FOTOGRAFIAS'
  | 'ESTIMACIONES'
  | 'ADMINISTRACION';

export interface ProjectDocumentDoc {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  category: DocumentCategory;
  dropboxUrl: string;
  dropboxPath: string;
  fileName: string;
  fileSizeBytes?: number;
  mimeType?: string;
  uploadedByEmail: string;
  notes?: string;
  visibleToEmails: string[];
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface AuditLogDoc {
  id: string;
  module: string;
  action: string;
  entityId?: string;
  entityFolio?: string;
  summary: string;
  actorEmail: string;
  actorName?: string;
  visibleToEmails: string[];
  createdAt?: TimestampLike;
}

export interface DashboardSnapshot {
  activeProjects: number;
  avgProgress: number;
  openRequisitions: number;
  urgentRequisitions: number;
  monthPurchasesMxn: number;
  payablesBalanceMxn: number;
  activeWorkers: number;
  workersWithImss: number;
  workersWithoutImss: number;
  inventoryMaintenance: number;
  pendingAccessRequests: number;
}
