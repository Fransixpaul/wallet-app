const express = require('express');
const pool = require('./db');
const app = express();
app.use(express.json());
const PORT = 3000;

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});
// Retrieves the wallet balance for a client.
app.get('/wallet/balance', (req, res) => {
  res.status(200).json({
    clientId: 1,
    balance: 40000,
    currency: 'NGN',
  });
});

app.get('/clients', async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM clients');
  res.status(200).json(rows);
});
// Retrieves all registered clients from the database
app.get('/clients/:id', async (req, res) => {
  const id = req.params.id;

  const [rows] = await pool.query('SELECT * FROM clients WHERE id = ?', [id]);
  if (rows.length === 0) {
    return res.status(404).json({ error: 'Client not found' });
  }
  res.status(200).json(rows[0]);
});
// creates a new client in the database.
app.post('/clients', async (req, res) => {
  const { name, email } = req.body;

  // Validate required client information
  if (!name || !email) {
    return res.status(400).json({ error: 'Name and email are required' });
  }

  try {
    const [result] = await pool.query(
      'INSERT INTO clients (name, email) VALUES (?, ?)',
      [name, email],
    );
    res.status(201).json({
      id: result.insertId,
      name,
      email,
    });
  } catch (error) {
    console.error(error);
    // Handles duplicat email addresses
    if (error.code === 'ER_DUP_ENTRY') {
      return res
        .status(409)
        .json({ error: 'A client with this email already exists' });
    }
    return res.status(500).json({ error: 'Something went wrong' });
  }
});
// Updates an existing client's information
app.put('/clients/:id', async (req, res) => {
  const id = req.params.id;
  const { name, email } = req.body;

  if (!name || !email) {
    return res.status(400).json({ error: 'Name and email are required' });
  }

  try {
    const [result] = await pool.query(
      'UPDATE clients SET name = ?, email = ? WHERE id = ?',
      [name, email, id],
    );
    // Check whether the requested client exists.
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Client not found' });
    }
    return res.status(200).json({
      id: Number(id),
      name,
      email,
    });
  } catch (error) {
    console.error(error);
    // Handle duplicate email addresses.
    if (error.code === 'ER_DUP_ENTRY') {
      return res
        .status(409)
        .json({ error: 'A client with this email already exists' });
    }
    return res.status(500).json({ error: 'Something went wrong' });
  }
});

// Deletes Client's information.
app.delete('/clients/:id', async (req, res) => {
  const id = req.params.id;

  try {
    const [result] = await pool.query('DELETE FROM clients WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Client not found' });
    }
    return res.status(204).send();
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/wallets/:clientId/deposit', async (req, res) => {
  const clientId = req.params.clientId;
  const { amount, description } = req.body;

  if (!(typeof amount === 'number' && amount > 0 && Number.isInteger(amount))) {
    return res.status(400).json({ error: 'Invalid amount' });
  }
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();
    const [rows] = await connection.query(
      'SELECT id FROM wallets WHERE client_id = ?',
      [clientId],
    );
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ error: 'Wallet not found' });
    }
    const walletId = rows[0].id;
    await connection.query(
      "INSERT INTO transactions (wallet_id, type, amount, description) VALUES (?, 'deposit', ?, ?)",
      [walletId, amount, description ?? null],
    );
    await connection.query(
      'UPDATE wallets SET balance = balance + ? WHERE id = ?',
      [amount, walletId],
    );

    const [newBalance] = await connection.query(
      'SELECT balance FROM  wallets WHERE id = ?',
      [walletId],
    );
    const balance = newBalance[0].balance;
    await connection.commit();

    res.status(201).json({ walletId, amount, balance });
  } catch (error) {
    await connection.rollback();
    console.error(error);

    return res.status(500).json({ error: 'Something went wrong' });
  } finally {
    connection.release();
  }
});

app.post('/wallets/:clientId/purchase', async (req, res) => {
  const clientId = req.params.clientId;
  const { amount, description } = req.body;

  if (!(typeof amount === 'number' && amount > 0 && Number.isInteger(amount))) {
    return res.status(400).json({ error: 'Invalid amount' });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();
    const [rows] = await connection.query(
      'SELECT id, balance FROM wallets WHERE client_id = ? FOR UPDATE',
      [clientId],
    );

    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ error: 'Wallet not found' });
    }

    if (rows[0].balance < amount) {
      await connection.rollback();
      return res.status(400).json({ error: 'Insufficient funds' });
    }
    const walletId = rows[0].id;
    await connection.query(
      "INSERT INTO transactions (wallet_id, type, amount, description) VALUES (?, 'purchase', ?, ?)",
      [walletId, amount, description ?? null],
    );
    await connection.query(
      'UPDATE wallets SET balance = balance - ? WHERE id = ?',
      [amount, walletId],
    );

    const [newBalance] = await connection.query(
      'SELECT balance FROM wallets WHERE id = ?',
      [walletId],
    );

    const balance = newBalance[0].balance;
    await connection.commit();

    res.status(201).json({ walletId, amount, balance });
  } catch (error) {
    await connection.rollback();
    console.error(error);
    return res.status(500).json({ error: 'Something went wrong' });
  } finally {
    connection.release();
  }
});

// Starts the Express API server
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
