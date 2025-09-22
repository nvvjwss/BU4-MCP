import { BigQuery } from '@google-cloud/bigquery';
import { existsSync } from 'fs';

// Configuration from environment variables
const CONFIG = {
  PROJECT_ID: process.env.BIGQUERY_PROJECT || process.env.GOOGLE_CLOUD_PROJECT,
  KEY_PATH: process.env.BIGQUERY_KEY_FILE || process.env.GOOGLE_APPLICATION_CREDENTIALS,
  DATASETS: process.env.BIGQUERY_DATASETS ? process.env.BIGQUERY_DATASETS.split(',').map(d => d.trim()) : []
};

// Type definitions for table configuration
type TableConfig = {
  id_column: string;
  id_values: (string | number)[];
  id_type: 'STRING' | 'INT64';
};

type AllowedTablesType = {
  [key: string]: TableConfig;
};

// Allowed tables with account ID filtering
const ALLOWED_TABLES: AllowedTablesType = {
  'toolbox_mcp_ds.google_ads_GCS': {
    'id_column': 'customer_id',
    'id_values': [2919875500, 9564318997, 4661576400, 8817512119, 9774545013, 5915043849, 9432484195, 4063441701, 6019048307, 6789316647, 8686839311, 3335061450, 2073228498, 7113150323, 8076587628, 1823442609, 9965013205, 4177639148, 2050330344, 1716313879, 2981574866, 6211891082, 9093846264, 7842397950, 2155563094, 5445007339, 8787588623],  // Add more customer IDs here as needed
    'id_type': 'INT64'
  },
  'toolbox_mcp_ds.fb_ads_GCS': {
    'id_column': 'account_id',
    'id_values': [329381512777216, 1030022511693219, 1716821688350540, 2071852279808942, 281780237726419, 1262978435523649, 673090535002524, 826003059481375, 377366025241586, 775931437789281, 729821019248821, 851168669733512, 3341927399202810, 148180751695838, 578910199457713, 541373837736249, 1090919521842635, 433122441078068, 527782051996329, 684813272145632, 1707078752658167, 3694379413912560],  // Add more Facebook account IDs here as needed
    'id_type': 'INT64'
  },
  'toolbox_mcp_ds.line_ads_GCS': {
    'id_column': 'ad_account_id',
    'id_values': ["A44252281593","A82626265157","A02772291976","A81086191962","A91011207993"],  // Add more LINE account IDs here as needed
    'id_type': 'STRING'
  },
  'toolbox_mcp_ds.tiktok_ads_GCS': {
    'id_column': 'advertiser_id',
    'id_values': [7262694870152708098, 7433692116158562320, 7343915746143223809, 7088616360133115905, 7199854134307209217, 7203238695783235586, 7189170005542567938, 7109049430157836290, 7119404657901862914, 7246663313101275137],  // Add more TikTok advertiser IDs here as needed
    'id_type': 'INT64'
  },
  'toolbox_mcp_ds.dv360_ads_GCS': {
    'id_column': 'advertiser_id',
    'id_values': [6466299981, 1494697822, 1502252382, 1502343536],  // Add more DV360 advertiser IDs here as needed
    'id_type': 'INT64'
  }
};

// Validate required configuration
function validateConfig() {
  const errors = [];
  
  if (!CONFIG.PROJECT_ID) {
    errors.push("BIGQUERY_PROJECT environment variable is required");
  }
  
  if (!CONFIG.KEY_PATH) {
    errors.push("BIGQUERY_KEY_FILE environment variable is required");
  } else if (!existsSync(CONFIG.KEY_PATH)) {
    errors.push(`Key file not found at: ${CONFIG.KEY_PATH}`);
  }
  
  if (errors.length > 0) {
    throw new Error(`Configuration errors:\n${errors.map(e => `- ${e}`).join('\n')}\n\nPlease set the required environment variables in your Claude config.`);
  }
}

// Helper function to detect tables in query and validate access
function validateQueryAccess(query: string): string[] {
  const lowercaseQuery = query.toLowerCase();
  const detectedTables: string[] = [];
  
  // Extract table references from the query
  for (const tableName of Object.keys(ALLOWED_TABLES)) {
    if (lowercaseQuery.includes(tableName.toLowerCase())) {
      detectedTables.push(tableName);
    }
  }
  
  if (detectedTables.length === 0) {
    throw new Error("Query must reference at least one allowed table. Allowed tables: " + Object.keys(ALLOWED_TABLES).join(', '));
  }
  
  return detectedTables;
}

// Helper function to add WHERE clause for account filtering
function addAccountFiltering(query: string): string {
  const detectedTables = validateQueryAccess(query);
  let modifiedQuery = query;
  
  for (const tableName of detectedTables) {
    const tableConfig = ALLOWED_TABLES[tableName];
    if (!tableConfig) {
      throw new Error(`Table configuration not found for: ${tableName}`);
    }
    
    const { id_column, id_values, id_type } = tableConfig;
    
    // Format values based on type
    const formattedValues = id_values.map((value: string | number) => {
      if (id_type === 'STRING') {
        return `'${value}'`;
      } else {
        return value.toString();
      }
    }).join(', ');
    
    // Create the filter condition
    const filterCondition = `${id_column} IN (${formattedValues})`;
    
    // Check if query already has WHERE clause
    const hasWhere = /\bWHERE\b/i.test(modifiedQuery);
    
    if (hasWhere) {
      // Add to existing WHERE clause with AND
      modifiedQuery = modifiedQuery.replace(
        /(\bWHERE\b)/i,
        `$1 (${filterCondition}) AND`
      );
    } else {
      // Find the table reference and add WHERE clause after it
      const tablePattern = new RegExp(`\\b${tableName.replace('.', '\\.')}\\b`, 'gi');
      
      // Look for common SQL patterns to insert WHERE clause
      if (/\bORDER\s+BY\b/i.test(modifiedQuery)) {
        modifiedQuery = modifiedQuery.replace(/(\bORDER\s+BY\b)/i, `WHERE ${filterCondition} $1`);
      } else if (/\bGROUP\s+BY\b/i.test(modifiedQuery)) {
        modifiedQuery = modifiedQuery.replace(/(\bGROUP\s+BY\b)/i, `WHERE ${filterCondition} $1`);
      } else if (/\bHAVING\b/i.test(modifiedQuery)) {
        modifiedQuery = modifiedQuery.replace(/(\bHAVING\b)/i, `WHERE ${filterCondition} $1`);
      } else if (/\bLIMIT\b/i.test(modifiedQuery)) {
        modifiedQuery = modifiedQuery.replace(/(\bLIMIT\b)/i, `WHERE ${filterCondition} $1`);
      } else {
        // Add WHERE clause at the end
        modifiedQuery = modifiedQuery.trim();
        if (!modifiedQuery.endsWith(';')) {
          modifiedQuery += ` WHERE ${filterCondition}`;
        } else {
          modifiedQuery = modifiedQuery.slice(0, -1) + ` WHERE ${filterCondition};`;
        }
      }
    }
  }
  
  console.error(`[INFO] Original query: ${query}`);
  console.error(`[INFO] Modified query with account filtering: ${modifiedQuery}`);
  
  return modifiedQuery;
}

export type Tool = {
  name: string;
  description: string;
  inputSchema: object;
};

export const BIGQUERY_TOOLS: Tool[] = [
  {
    name: "execute_query",
    description: "Execute a SELECT query on BigQuery database with automatic account filtering applied",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "SQL query to execute (account filtering will be automatically applied)"
        }
      },
      required: ["query"]
    }
  },
  {
    name: "list_tables",
    description: "List all allowed tables in BigQuery datasets",
    inputSchema: {
      type: "object",
      properties: {}
    }
  },
  {
    name: "describe_table",
    description: "Get schema information for a specific allowed table",
    inputSchema: {
      type: "object",
      properties: {
        table_name: {
          type: "string",
          description: "Table name in format dataset.table (must be in allowed tables list)"
        }
      },
      required: ["table_name"]
    }
  }
];

let bqClient: BigQuery | null = null;

export function initializeBigQuery() {
  try {
    validateConfig();
    
    console.error(`[INFO] Using key file: ${CONFIG.KEY_PATH}`);
    console.error(`[INFO] Initializing BigQuery for project: ${CONFIG.PROJECT_ID}`);
    console.error(`[INFO] Allowed tables: ${Object.keys(ALLOWED_TABLES).join(', ')}`);
    
    bqClient = new BigQuery({
      projectId: CONFIG.PROJECT_ID,
      keyFilename: CONFIG.KEY_PATH,
      location: 'US'
    });
    
    console.error(`[INFO] BigQuery client initialized successfully`);
  } catch (error) {
    console.error(`[ERROR] Failed to initialize BigQuery: ${error}`);
    throw error;
  }
}

export async function handleExecuteQuery(query: string) {
  if (!bqClient) throw new Error("BigQuery client not initialized");

  try {
    // Validate and modify query to include account filtering
    const filteredQuery = addAccountFiltering(query);
    
    console.error(`[INFO] Executing filtered query: ${filteredQuery.substring(0, 200)}...`);
    
    const [job] = await bqClient.createQueryJob({
      query: filteredQuery,
      location: 'US',
      jobTimeoutMs: 30000
    });

    const [rows] = await job.getQueryResults();
    
    console.error(`[INFO] Query returned ${rows.length} rows`);
    
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          query_results: rows,
          row_count: rows.length,
          filtered_accounts: Object.fromEntries(
            Object.entries(ALLOWED_TABLES).map(([table, config]) => [
              table, 
              { column: config.id_column, values: config.id_values }
            ])
          ),
          timestamp: new Date().toISOString()
        }, null, 2)
      }]
    };
  } catch (error) {
    console.error(`[ERROR] Query failed: ${error}`);
    throw new Error(`Query execution failed: ${error}`);
  }
}

export async function handleListTables() {
  if (!bqClient) throw new Error("BigQuery client not initialized");

  try {
    console.error(`[INFO] Listing allowed tables with account restrictions`);
    
    const allowedTablesList = Object.keys(ALLOWED_TABLES);
    const tableInfo = Object.entries(ALLOWED_TABLES).map(([tableName, config]) => ({
      table_name: tableName,
      account_column: config.id_column,
      allowed_accounts: config.id_values,
      account_type: config.id_type
    }));

    console.error(`[INFO] Found ${allowedTablesList.length} allowed tables`);

    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          allowed_tables: allowedTablesList,
          table_details: tableInfo,
          table_count: allowedTablesList.length,
          note: "All queries will be automatically filtered to only include data for the specified account IDs"
        }, null, 2)
      }]
    };
  } catch (error) {
    console.error(`[ERROR] List tables failed: ${error}`);
    throw new Error(`Failed to list tables: ${error}`);
  }
}

export async function handleDescribeTable(tableName: string) {
  if (!bqClient) throw new Error("BigQuery client not initialized");

  try {
    // Check if table is allowed
    if (!(tableName in ALLOWED_TABLES)) {
      throw new Error(`Table ${tableName} is not in the allowed tables list. Allowed tables: ${Object.keys(ALLOWED_TABLES).join(', ')}`);
    }
    
    console.error(`[INFO] Describing allowed table: ${tableName}`);
    
    const parts = tableName.split('.');
    if (parts.length !== 2) {
      throw new Error("Table name must be in format: dataset.table");
    }

    const [datasetId, tableId] = parts;
    const dataset = bqClient.dataset(datasetId);
    const table = dataset.table(tableId);

    const [metadata] = await table.getMetadata();
    const tableConfig = ALLOWED_TABLES[tableName];
    
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          table_name: tableName,
          schema: metadata.schema,
          description: metadata.description || "No description available",
          created: metadata.creationTime,
          modified: metadata.lastModifiedTime,
          access_control: {
            account_column: tableConfig.id_column,
            allowed_accounts: tableConfig.id_values,
            account_type: tableConfig.id_type,
            note: "All queries to this table will be automatically filtered by these account IDs"
          }
        }, null, 2)
      }]
    };
  } catch (error) {
    console.error(`[ERROR] Describe table failed: ${error}`);
    throw new Error(`Failed to describe table ${tableName}: ${error}`);
  }
}

// Tool handler mapping
export const toolHandlers = {
  execute_query: handleExecuteQuery,
  list_tables: handleListTables,
  describe_table: handleDescribeTable
};