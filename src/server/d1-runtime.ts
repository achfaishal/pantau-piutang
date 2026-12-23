import { SqlActiveSnapshotReadRepository, createGetActiveAgingState } from "../aging/index.js";
import { SqlAuthRepository, createAuthenticationService, sessionCookiePolicy } from "../auth/index.js";
import { SqlCollectionContactRepository, createReplaceCollectionContact, createWhatsAppShortcutService } from "../contact/index.js";
import { createGetDashboardMonitoringState, getCustomerInvoices } from "../dashboard/index.js";
import { SqlFollowUpHistoryReadRepository, SqlFollowUpWriteRepository, createCorrectFollowUp, createGetFollowUpQueue, createRecordFollowUp } from "../follow-up/index.js";
import { D1ChunkedImportPreparationRepository, SqlImportActivationRepository, createConfirmAndActivatePreparedImport, createPrepareErpImport } from "../import/application/index.js";
import { createApplicationApi, type ApplicationApiServices } from "./application-api.js";
import { validateProductionRuntimeConfig } from "./runtime-config.js";
import { createRuntimeBusinessClock } from "./runtime-clock.js";
import {
  createD1BatchExecutor,
  type D1BatchDatabase,
} from "../persistence/d1-batch-executor.js";

type SqlValue = string | number | null;
export type D1RuntimeEnvironment = Readonly<{
  DB?: D1BatchDatabase;
  ASSETS?: Readonly<{ fetch(request: Request): Promise<Response> }>;
  APP_ORIGIN?: string;
  BUSINESS_TIMEZONE?: string;
  MAX_XLSX_BYTES?: string;
}>;

export function createD1ApplicationWorker(env: D1RuntimeEnvironment) {
  const config = validateProductionRuntimeConfig(env);
  const sql = createD1BatchExecutor(config.database as D1BatchDatabase);
  const authRepository = new SqlAuthRepository({
    first: async <T>(statement: string, parameters: readonly SqlValue[]) =>
      (await sql.first<T>(statement, parameters)) ?? null,
    run: sql.run,
  });
  const authenticator = createAuthenticationService({ repository: authRepository });
  const active = createGetActiveAgingState(new SqlActiveSnapshotReadRepository(sql));
  const dashboard = createGetDashboardMonitoringState(active);
  const followUpRepository = new SqlFollowUpWriteRepository(sql);
  const contactRepository = new SqlCollectionContactRepository(sql);
  const whatsapp = createWhatsAppShortcutService({ repository: contactRepository, getActiveAgingState: active });
  const services: ApplicationApiServices = Object.freeze({
    authenticator,
    prepareImport: createPrepareErpImport({ repository: new D1ChunkedImportPreparationRepository(config.database as D1BatchDatabase) }),
    confirmImport: createConfirmAndActivatePreparedImport({ repository: new SqlImportActivationRepository(sql) }),
    getDashboard: dashboard,
    async getCustomerInvoices(input) {
      const state = await dashboard({ currentBusinessDate: input.currentBusinessDate });
      return state.ok ? getCustomerInvoices(state.value, input.customerId, { overdueOnly: input.overdueOnly === true }) : state;
    },
    getFollowUpQueue: createGetFollowUpQueue({ getActiveAgingState: active,
      historyRepository: new SqlFollowUpHistoryReadRepository(sql) }),
    recordFollowUp: createRecordFollowUp({ repository: followUpRepository, getActiveAgingState: active }),
    correctFollowUp: createCorrectFollowUp({ repository: followUpRepository, getActiveAgingState: active }),
    getActiveContact: (customerId) => contactRepository.loadActiveContact(customerId),
    replaceContact: createReplaceCollectionContact({ repository: contactRepository }),
    createWhatsAppPreview: whatsapp.createPreview,
    createWhatsAppLink: whatsapp.createLink,
  });
  return createApplicationApi({
    services,
    clock: createRuntimeBusinessClock(config.businessTimeZone),
    cookiePolicy: sessionCookiePolicy("production"),
    appOrigin: config.appOrigin,
    ...(config.maxXlsxBytes === undefined ? {} : { maxXlsxBytes: config.maxXlsxBytes }),
    ...(env.ASSETS ? { assetFetch: (request) => env.ASSETS!.fetch(request) } : {}),
  });
}
