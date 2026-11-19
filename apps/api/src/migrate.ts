/** @file 執行一次性的版本化 schema 建立；僅建立本系統資料表，不使用 sync alter 或刪除資料。 */
import 'reflect-metadata';
import { DataTypes } from 'sequelize';
import { database, tables, usageEventFields, executionFields, templateFields } from './db';

/** 使用 Sequelize QueryInterface 保留 MariaDB 相容性。 */
const query = database.getQueryInterface();
async function migrate() {
  await database.authenticate();
  /** migration 記錄是唯一允許在每次啟動檢查時建立的固定小表。 */
  await query.createTable('schema_migrations', { name: { type: DataTypes.STRING, primaryKey: true } });
  /** 讀取已套用 migration，整個系統僅使用專用資料庫。 */
  const applied = await query.select(null, 'schema_migrations', { where: { name: '001_initial' } }) as unknown[];
  if (!applied.length) {
    for (const [name, fields] of Object.entries(tables)) {
      await query.createTable(name, { ...fields, createdAt: { type: DataTypes.DATE(3), allowNull: false }, updatedAt: { type: DataTypes.DATE(3), allowNull: false } });
    }
    await query.addIndex('jobs', ['state', 'runAt']);
    await query.addIndex('messages', ['sessionId', 'createdAt']);
    await query.addIndex('schedules', ['state', 'nextRunAt']);
    await query.bulkInsert('schema_migrations', [{ name: '001_initial' }]);
  }
  const usageApplied = await query.select(null, 'schema_migrations', { where: { name: '002_usage_events' } }) as unknown[];
  if (!usageApplied.length) {
    const sessionColumns = await query.describeTable('sessions');
    if (!sessionColumns.usageBaselinePending) {
      await query.addColumn('sessions', 'usageBaselinePending', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
      await query.bulkUpdate('sessions', { usageBaselinePending: true }, { usage: null });
    }
    await query.createTable('usage_events', { ...usageEventFields, createdAt: { type: DataTypes.DATE(3), allowNull: false }, updatedAt: { type: DataTypes.DATE(3), allowNull: false } });
    await query.addIndex('usage_events', ['createdAt']);
    await query.bulkInsert('schema_migrations', [{ name: '002_usage_events' }]);
  }
  /** 新增執行快照；歷史資料不以當前 session 設定猜測回填。 */
  const executionsApplied = await query.select(null, 'schema_migrations', { where: { name: '003_executions' } }) as unknown[];
  if (!executionsApplied.length) {
    await query.createTable('executions', { ...executionFields, createdAt: { type: DataTypes.DATE(3), allowNull: false }, updatedAt: { type: DataTypes.DATE(3), allowNull: false } });
    await query.addIndex('executions', ['sessionId', 'createdAt']);
    await query.bulkInsert('schema_migrations', [{ name: '003_executions' }]);
  }
  const localFilesApplied = await query.select(null, 'schema_migrations', { where: { name: '004_local_files' } }) as unknown[];
  if (!localFilesApplied.length) {
    const columns = await query.describeTable('sessions');
    if (!columns.localFilesEnabled) await query.addColumn('sessions', 'localFilesEnabled', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
    await query.bulkInsert('schema_migrations', [{ name: '004_local_files' }]);
  }
  /** 專案範本與聊天的範本關聯；既有聊天保持無範本。 */
  const templatesApplied = await query.select(null, 'schema_migrations', { where: { name: '005_templates' } }) as unknown[];
  if (!templatesApplied.length) {
    await query.createTable('templates', { ...templateFields, createdAt: { type: DataTypes.DATE(3), allowNull: false }, updatedAt: { type: DataTypes.DATE(3), allowNull: false } });
    const columns = await query.describeTable('sessions');
    if (!columns.templateId) await query.addColumn('sessions', 'templateId', { type: DataTypes.UUID, allowNull: true });
    await query.bulkInsert('schema_migrations', [{ name: '005_templates' }]);
  }
  /** 範本的能力設定與版本、聊天的能力快照；既有範本沿用目錄設定，既有聊天沒有快照。 */
  const capabilitiesApplied = await query.select(null, 'schema_migrations', { where: { name: '006_template_capabilities' } }) as unknown[];
  if (!capabilitiesApplied.length) {
    const templateColumns = await query.describeTable('templates');
    if (!templateColumns.capabilities) await query.addColumn('templates', 'capabilities', { type: DataTypes.JSON, allowNull: true });
    if (!templateColumns.version) await query.addColumn('templates', 'version', { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 });
    const sessionColumns = await query.describeTable('sessions');
    if (!sessionColumns.selection) await query.addColumn('sessions', 'selection', { type: DataTypes.JSON, allowNull: true });
    await query.bulkInsert('schema_migrations', [{ name: '006_template_capabilities' }]);
  }
  await database.close();
  console.log('資料庫 migration 完成');
}
migrate().catch(async () => { console.error('Migration 失敗，請檢查資料庫設定及 migration 狀態。'); await database.close(); process.exitCode = 1; });
