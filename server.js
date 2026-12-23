require('dotenv').config(); // <-- Debe ser la línea 1
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const mongoose = require('mongoose');
const { Chess } = require('chess.js');
const User = require('./src/models/User');
const PartidaActiva = require('./src/models/PartidaActiva');
const app = express();
app.use(cors());
app.use(express.json());

global.temporizadoresDesconexion = {};
global.usuariosConectados = {};

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// ==========================================
// CONEXIÓN A LA BASE DE DATOS MONGODB
// ==========================================
if (!process.env.MONGO_URI) {
  console.error('❌ Falta la variable de entorno MONGO_URI. Configúrala antes de iniciar el servidor.');
  process.exit(1);
}

mongoose.connect(process.env.MONGO_URI, {
  dbName: 'ajedrez_db',
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 5000,
})
  .then(() => console.log('✅ Conectado exitosamente a MongoDB Atlas (ajedrez_db)'))
  .catch(err => {
    console.error('❌ Error al conectar a MongoDB Atlas:', err);
    process.exit(1);
  });

// Ruta de verificación de estado para hosting en la nube
app.get('/health', (req, res) => {
  res.status(200).json({
    ok: true,
    mongoConectado: mongoose.connection.readyState === 1,
    baseDeDatos: mongoose.connection.name,
    catalogoItems: Object.keys(CATALOGO_TIENDA_COMPAT).length,
  });
});

// ==========================================
// HELPERS Y CATÁLOGOS DE TIENDA / MONEDAS
// ==========================================
const esEmailValido = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const esObjectIdValido = (id) => Boolean(id && mongoose.Types.ObjectId.isValid(String(id)));
const escaparRegex = (texto = '') => String(texto).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const regexExactoInsensible = (texto = '') => new RegExp(`^${escaparRegex(String(texto).trim())}$`, 'i');
const limpiarEmblema = (val) => (typeof val === 'string' && val.trim() ? val.trim().slice(0, 8) : null);

const PAQUETES_MONEDAS = {
  pack_250: { id: 'pack_250', monedas: 250, etiqueta: '250 Monedas' },
  pack_600: { id: 'pack_600', monedas: 600, etiqueta: '600 Monedas' },
  pack_1500: { id: 'pack_1500', monedas: 1500, etiqueta: '1,500 Monedas' },
};

// Ajusta o agrega aquí los IDs exactos de tus cosméticos y su costo real en monedas
const PRECIOS_COSMETICOS = {
  marmol_esmeralda: 250,
  madera_rustica: 200,
  plano_blue_prime: 300,
  cosmos_nebulosa: 400,
  chispas_igneas: 250,
  impacto_relampago: 300,
  fuego: 150,
  oro: 350,
  neon: 300,
};

const COSMETICOS_GRATIS_POR_CATEGORIA = {
  frame: ['clasico', 'ninguno'],
  pieceSet: ['clasico'],
  trailVfx: ['ninguno', 'clasico'],
  captureVfx: ['ninguno', 'clasico'],
  boardTheme: ['clasico', 'marmol'],
  title: ['', 'Novato'],
  banner: ['clasico', 'ninguno'],
  clockStyle: ['clasico'],
};

const puedeEquiparCosmetico = (user, categoria, valor) => {
  if (!valor) return false;
  const permitidosBase = COSMETICOS_GRATIS_POR_CATEGORIA[categoria] || [];
  if (permitidosBase.includes(valor)) return true;
  if (!Object.prototype.hasOwnProperty.call(PRECIOS_COSMETICOS, valor)) return false;
  return Array.isArray(user.cosmeticosComprados) && user.cosmeticosComprados.includes(valor);
};

const formatearUsuarioCliente = (user) => ({
  id: user._id,
  usuario: user.usuario,
  email: user.email,
  elo: user.elo,
  avatar: user.avatar || '',
  pais: user.pais || 'México',
  monedas: user.monedas ?? 500,
  cosmeticosComprados: user.cosmeticosComprados || [],
  cosmeticosEquipados: user.cosmeticosEquipados || {},
  partidasJugadas: user.partidasJugadas || 0,
  partidasGanadas: user.partidasGanadas || 0,
  partidasPerdidas: user.partidasPerdidas || 0,
  partidasEmpatadas: user.partidasEmpatadas || 0,
  historialPartidas: user.historialPartidas || []
});

app.get('/api/usuario/publico/:nombreUsuario', async (req, res) => {
  try {
    const nombreUsuario = req.params.nombreUsuario ? req.params.nombreUsuario.trim() : '';
    if (!nombreUsuario) {
      return res.status(400).json({ exito: false, mensaje: 'Nombre de usuario inválido.' });
    }

    const user = await User.findOne({
      usuario: { $regex: regexExactoInsensible(nombreUsuario) }
    });

    if (!user) {
      return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });
    }

    return res.status(200).json({
      exito: true,
      usuario: {
        id: user._id,
        usuario: user.usuario,
        elo: user.elo,
        avatar: user.avatar || '',
        pais: user.pais || 'No especificado',
        cosmeticosEquipados: user.cosmeticosEquipados || {},
        partidasJugadas: user.partidasJugadas || 0,
        partidasGanadas: user.partidasGanadas || 0,
        partidasPerdidas: user.partidasPerdidas || 0,
        partidasEmpatadas: user.partidasEmpatadas || 0,
      }
    });
  } catch (error) {
    console.error("Error al obtener perfil público:", error);
    return res.status(500).json({ exito: false, mensaje: 'Error interno en el servidor.' });
  }
});

// ==========================================
// TOP 10 ELO (LEADERBOARD)
// ==========================================
const obtenerTopEloHandler = async (req, res) => {
  try {
    const topUsers = await User.find({})
      .sort({ elo: -1, partidasGanadas: -1, _id: 1 })
      .limit(10)
      .select('usuario elo partidasGanadas partidasEmpatadas partidasPerdidas cosmeticosEquipados')
      .lean();

    const ranking = topUsers.map((u) => ({
      id: String(u._id),
      username: u.usuario,
      usuario: u.usuario,
      elo: u.elo ?? 1000,
      wins: u.partidasGanadas || 0,
      draws: u.partidasEmpatadas || 0,
      losses: u.partidasPerdidas || 0,
      frame: u.cosmeticosEquipados?.frame || 'acero',
      emblem: u.cosmeticosEquipados?.emblem || null,
    }));

    return res.status(200).json({
      exito: true,
      ranking,
      players: ranking,
    });
  } catch (error) {
    console.error('Error al obtener Top 10 Elo:', error);
    return res.status(500).json({
      exito: false,
      mensaje: 'Error interno al obtener el ranking Top Elo.',
    });
  }
};

app.get('/api/leaderboard', obtenerTopEloHandler);
app.get('/api/ranking', obtenerTopEloHandler);
app.get('/api/top-elo', obtenerTopEloHandler);

// ==========================================
// RUTA DE TIENDA, MONEDAS Y COSMÉTICOS
// ==========================================
app.post('/api/monedas/comprar', async (req, res) => {
  try {
    const { userId, paqueteId } = req.body || {};

    if (!esObjectIdValido(userId)) {
      return res.status(400).json({ exito: false, mensaje: 'ID de usuario inválido.' });
    }

    if (!paqueteId || !Object.prototype.hasOwnProperty.call(PAQUETES_MONEDAS, paqueteId)) {
      return res.status(400).json({
        exito: false,
        mensaje: 'Selecciona un paquete de monedas válido.',
        paquetesMonedas: Object.values(PAQUETES_MONEDAS)
      });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });
    }

    const paquete = PAQUETES_MONEDAS[paqueteId];
    const saldoActual = user.monedas ?? 500;
    user.monedas = saldoActual + paquete.monedas;
    await user.save();

    return res.status(200).json({
      exito: true,
      mensaje: `¡Compra exitosa! Se añadieron +${paquete.monedas} monedas a tu saldo.`,
      monedasAgregadas: paquete.monedas,
      usuario: formatearUsuarioCliente(user)
    });
  } catch (error) {
    console.error("Error al comprar monedas:", error);
    return res.status(500).json({ exito: false, mensaje: 'Error interno al procesar la compra de monedas.' });
  }
});

app.post('/api/cosmeticos/accion', async (req, res) => {
  try {
    const { userId, frame, pieceSet, trailVfx, captureVfx, boardTheme, title, banner, clockStyle, comprarId } = req.body || {};

    if (!esObjectIdValido(userId)) {
      return res.status(400).json({ exito: false, mensaje: 'ID de usuario inválido.' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });
    }

    if (!Array.isArray(user.cosmeticosComprados)) {
      user.cosmeticosComprados = [];
    }
    if (user.monedas === undefined || user.monedas === null) {
      user.monedas = 500;
    }

    if (comprarId) {
      const idCosmetico = String(comprarId).trim();
      if (!Object.prototype.hasOwnProperty.call(PRECIOS_COSMETICOS, idCosmetico)) {
        return res.status(400).json({ exito: false, mensaje: 'Artículo no válido en el catálogo.' });
      }

      const costo = PRECIOS_COSMETICOS[idCosmetico];

      if (!user.cosmeticosComprados.includes(idCosmetico)) {
        const saldoActual = user.monedas;
        if (saldoActual < costo) {
          const faltan = costo - saldoActual;
          return res.status(400).json({
            exito: false,
            codigo: 'MONEDAS_INSUFICIENTES',
            mensaje: `No te alcanzan las monedas: tienes ${saldoActual}, cuesta ${costo} y te faltan ${faltan} monedas. ¿Deseas comprar monedas?`,
            saldoActual,
            costo,
            faltan,
            sugerirCompraMonedas: true,
            paquetesMonedas: Object.values(PAQUETES_MONEDAS)
          });
        }

        user.monedas = saldoActual - costo;
        user.cosmeticosComprados.push(idCosmetico);
      }
    }

    if (!user.cosmeticosEquipados) user.cosmeticosEquipados = {};

    const camposAEquipar = [
      ['frame', frame],
      ['pieceSet', pieceSet],
      ['trailVfx', trailVfx],
      ['captureVfx', captureVfx],
      ['boardTheme', boardTheme],
      ['title', title],
      ['banner', banner],
      ['clockStyle', clockStyle],
    ];

    for (const [campo, valor] of camposAEquipar) {
      if (valor !== undefined && valor !== null) {
        if (!puedeEquiparCosmetico(user, campo, valor)) {
          return res.status(403).json({
            exito: false,
            codigo: 'COSMETICO_NO_COMPRADO',
            mensaje: `Debes comprar este artículo antes de equiparlo.`
          });
        }
        user.cosmeticosEquipados[campo] = valor;
      }
    }

    await user.save();

    return res.status(200).json({
      exito: true,
      mensaje: '¡Actualizado con éxito!',
      usuario: formatearUsuarioCliente(user)
    });
  } catch (error) {
    console.error("Error en acción de cosméticos:", error);
    return res.status(500).json({ exito: false, mensaje: 'Error interno en el servidor.' });
  }
});

// RUTA TEMPORAL PARA PRUEBAS: habilitada solo con ALLOW_TEST_COINS="true"
app.post('/api/cosmeticos/prueba-monedas', async (req, res) => {
  try {
    if (process.env.ALLOW_TEST_COINS !== 'true') {
      return res.status(403).json({
        exito: false,
        mensaje: 'La ruta temporal de prueba de monedas está deshabilitada.'
      });
    }

    const { userId, usuario, cantidad = 500 } = req.body || {};
    let user = null;

    if (userId) {
      if (!esObjectIdValido(userId)) {
        return res.status(400).json({ exito: false, mensaje: 'ID de usuario inválido.' });
      }
      user = await User.findById(userId);
    } else if (usuario) {
      user = await User.findOne({ usuario: { $regex: regexExactoInsensible(usuario) } });
    }

    if (!user) {
      return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });
    }

    if (String(user.usuario || '').trim().toLowerCase() !== 'jugador1') {
      return res.status(403).json({
        exito: false,
        mensaje: 'Esta función temporal solo está habilitada para jugador1.'
      });
    }

    const suma = Math.min(Math.max(Number(cantidad) || 500, 1), 5000);
    user.monedas = (user.monedas ?? 500) + suma;
    await user.save();

    return res.status(200).json({
      exito: true,
      mensaje: `+${suma} monedas agregadas a jugador1.`,
      usuario: formatearUsuarioCliente(user)
    });
  } catch (error) {
    console.error("Error al agregar monedas de prueba:", error);
    return res.status(500).json({ exito: false, mensaje: 'Error interno en el servidor.' });
  }
});

app.post('/api/registro', async (req, res) => {
  try {
    let { usuario, email, password, pais } = req.body || {};

    usuario = usuario ? String(usuario).trim() : '';
    email = email ? String(email).trim().toLowerCase() : '';
    password = password ? String(password).trim() : '';
    pais = pais ? String(pais).trim() : 'México';

    if (!usuario || !email || !password) {
      return res.status(400).json({ exito: false, mensaje: 'Por favor completa todos los campos.' });
    }

    if (usuario.length < 3) {
      return res.status(400).json({ exito: false, mensaje: 'El nombre de usuario debe tener al menos 3 caracteres.' });
    }

    if (!esEmailValido(email)) {
      return res.status(400).json({ exito: false, mensaje: 'Por favor ingresa un correo electrónico válido.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ exito: false, mensaje: 'La contraseña debe tener al menos 6 caracteres.' });
    }

    const usuarioExistente = await User.findOne({ usuario: { $regex: regexExactoInsensible(usuario) } });
    if (usuarioExistente) {
      return res.status(400).json({ exito: false, mensaje: 'El nombre de usuario ya está registrado.' });
    }

    const emailExistente = await User.findOne({ email });
    if (emailExistente) {
      return res.status(400).json({ exito: false, mensaje: 'El correo electrónico ya está registrado.' });
    }

    const nuevoUsuario = new User({ usuario, email, password, pais });
    await nuevoUsuario.save();

    return res.status(200).json({
      exito: true,
      mensaje: '¡Usuario registrado exitosamente!',
      usuario: formatearUsuarioCliente(nuevoUsuario)
    });
  } catch (error) {
    console.error("Error en registro:", error);
    return res.status(500).json({ exito: false, mensaje: 'Error interno en el servidor al registrar.' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    let { usuario, password } = req.body || {};

    usuario = usuario ? String(usuario).trim() : '';
    password = password ? String(password).trim() : '';

    if (!usuario || !password) {
      return res.status(400).json({ exito: false, mensaje: 'Por favor ingresa usuario y contraseña.' });
    }

    const user = await User.findOne({ usuario: { $regex: regexExactoInsensible(usuario) } });
    if (!user) {
      return res.status(404).json({ exito: false, mensaje: 'El nombre de usuario no existe en la base de datos.' });
    }

    const esCorrecta = await user.compararPassword(password);
    if (!esCorrecta) {
      return res.status(401).json({ exito: false, mensaje: 'La contraseña ingresada es incorrecta.' });
    }

    return res.status(200).json({
      exito: true,
      mensaje: '¡Inicio de sesión exitoso!',
      usuario: formatearUsuarioCliente(user)
    });
  } catch (error) {
    console.error("Error en login:", error);
    return res.status(500).json({ exito: false, mensaje: 'Error interno en el servidor al iniciar sesión.' });
  }
});

// ==========================================
// RECUPERACIÓN DE CONTRASEÑA CON CÓDIGO OTP (BREVO API)
// ==========================================
app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const email = req.body?.email ? String(req.body.email).trim().toLowerCase() : '';
    const isEn = req.body?.lang === 'en';

    if (!email || !esEmailValido(email)) {
      return res.status(400).json({
        exito: false,
        mensaje: isEn ? 'Please enter a valid email address.' : 'Por favor ingresa un correo electrónico válido.',
      });
    }

    if (!process.env.EMAIL_USER || !process.env.BREVO_API_KEY) {
      return res.status(503).json({
        exito: false,
        mensaje: isEn
          ? 'Email service is not configured on the server.'
          : 'El servicio de correo aún no está configurado en el servidor.',
      });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({
        exito: false,
        mensaje: isEn
          ? 'No account was found with that email.'
          : 'No se encontró ninguna cuenta con ese correo.',
      });
    }

    const code = Math.floor(100000 + Math.random() * 900000).toString();
    user.resetPasswordCode = code;
    user.resetPasswordExpires = new Date(Date.now() + 15 * 60 * 1000);
    await user.save();

    const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'accept': 'application/json',
        'api-key': process.env.BREVO_API_KEY,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: 'Krono Chess', email: process.env.EMAIL_USER },
        to: [{ email: user.email, name: user.usuario }],
        subject: isEn
          ? 'Krono Chess - Password Recovery Code'
          : 'Krono Chess - Código de recuperación de contraseña',
        htmlContent: `
          <div style="font-family: Arial, sans-serif; background: #0f131d; color: #f1f5f9; padding: 24px; border-radius: 12px; max-width: 480px;">
            <h2 style="color: #fbbf24; margin-top: 0;">Krono Chess</h2>
            <p>${isEn ? `Hello <b>${user.usuario}</b>, your 6-digit recovery code is:` : `Hola <b>${user.usuario}</b>, tu código de recuperación de 6 dígitos es:`}</p>
            <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #22d3ee; background: #1e293b; padding: 12px 20px; border-radius: 8px; display: inline-block; margin: 8px 0;">
              ${code}
            </div>
            <p style="font-size: 12px; color: #94a3b8; margin-top: 16px;">
              ${isEn ? 'This code expires in 15 minutes.' : 'Este código expira en 15 minutos.'}
            </p>
          </div>
        `,
      }),
    });

    if (!brevoRes.ok) {
      const errData = await brevoRes.json().catch(() => ({}));
      throw new Error(errData?.message || `Error HTTP ${brevoRes.status} en Brevo`);
    }

    return res.status(200).json({
      exito: true,
      mensaje: isEn
        ? 'A 6-digit code was sent to your email.'
        : 'Se envió un código de 6 dígitos a tu correo.',
    });
  } catch (error) {
    console.error('Error en /api/auth/forgot-password:', error);
    return res.status(500).json({
      exito: false,
      mensaje: `Error al enviar correo: ${error?.message || 'Error desconocido en Brevo.'}`,
    });
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const email = req.body?.email ? String(req.body.email).trim().toLowerCase() : '';
    const code = req.body?.code ? String(req.body.code).trim() : '';
    const newPassword = req.body?.newPassword ? String(req.body.newPassword).trim() : '';
    const isEn = req.body?.lang === 'en';

    if (!email || !code || newPassword.length < 6) {
      return res.status(400).json({
        exito: false,
        mensaje: isEn
          ? 'Please enter the 6-digit code and a password of at least 6 characters.'
          : 'Ingresa el código de 6 dígitos y una contraseña de al menos 6 caracteres.',
      });
    }

    const user = await User.findOne({
      email,
      resetPasswordCode: code,
      resetPasswordExpires: { $gt: new Date() },
    });

    if (!user) {
      return res.status(400).json({
        exito: false,
        mensaje: isEn
          ? 'The code is invalid or has expired.'
          : 'El código es inválido o ha expirado.',
      });
    }

    user.password = newPassword;
    user.resetPasswordCode = null;
    user.resetPasswordExpires = null;
    await user.save();

    return res.status(200).json({
      exito: true,
      mensaje: isEn
        ? 'Password updated successfully.'
        : 'Contraseña actualizada correctamente.',
    });
  } catch (error) {
    console.error('Error en /api/auth/reset-password:', error);
    return res.status(500).json({
      exito: false,
      mensaje: 'Error interno al restablecer la contraseña.',
    });
  }
});

app.post('/api/usuario/avatar', async (req, res) => {
  try {
    const { userId, avatarUrl } = req.body || {};
    if (!esObjectIdValido(userId) || !avatarUrl) {
      return res.status(400).json({ exito: false, mensaje: 'Datos incompletos o ID inválido.' });
    }

    const user = await User.findByIdAndUpdate(userId, { avatar: avatarUrl }, { new: true });
    if (!user) {
      return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });
    }

    return res.status(200).json({
      exito: true,
      mensaje: '¡Avatar actualizado exitosamente!',
      avatar: user.avatar
    });
  } catch (error) {
    console.error("Error al actualizar avatar:", error);
    return res.status(500).json({ exito: false, mensaje: 'Error al cambiar avatar.' });
  }
});

// ==========================================
// RUTAS DEL SISTEMA DE AMIGOS
// ==========================================
app.post('/api/amigos/agregar', async (req, res) => {
  try {
    let { usuarioId, amigoUsuario } = req.body || {};
    amigoUsuario = amigoUsuario ? String(amigoUsuario).trim() : '';

    if (!esObjectIdValido(usuarioId)) {
      return res.status(400).json({ exito: false, mensaje: 'ID de usuario inválido.' });
    }

    if (!amigoUsuario) {
      return res.status(400).json({ exito: false, mensaje: 'Ingresa un nombre de usuario válido.' });
    }

    const usuario = await User.findById(usuarioId);
    if (!usuario) {
      return res.status(404).json({ exito: false, mensaje: 'Usuario solicitante no encontrado.' });
    }

    const amigoEncontrado = await User.findOne({ usuario: { $regex: regexExactoInsensible(amigoUsuario) } });
    if (!amigoEncontrado) {
      return res.status(404).json({ exito: false, mensaje: 'El usuario no existe.' });
    }

    if (String(usuario._id) === String(amigoEncontrado._id)) {
      return res.status(400).json({ exito: false, mensaje: 'No puedes agregarte a ti mismo.' });
    }

    if (usuario.amigos.some(id => String(id) === String(amigoEncontrado._id))) {
      return res.status(400).json({ exito: false, mensaje: 'Ya están en tu lista de amigos.' });
    }

    usuario.amigos.push(amigoEncontrado._id);
    await usuario.save();

    return res.status(200).json({
      exito: true,
      mensaje: `¡${amigoEncontrado.usuario} agregado a tus amigos!`,
      amigo: {
        id: amigoEncontrado._id,
        usuario: amigoEncontrado.usuario,
        elo: amigoEncontrado.elo
      }
    });
  } catch (err) {
    console.error("Error al agregar amigo:", err);
    return res.status(500).json({ exito: false, mensaje: 'Error en el servidor.' });
  }
});

app.post('/api/amigos/lista', async (req, res) => {
  try {
    const { userId } = req.body || {};
    if (!esObjectIdValido(userId)) {
      return res.status(400).json({ exito: false, mensaje: 'ID de usuario inválido.' });
    }

    const user = await User.findById(userId).populate('amigos', 'usuario elo partidasGanadas partidasPerdidas');

    if (!user) return res.status(404).json({ exito: false });

    const amigosConEstado = user.amigos.map(amigo => {
      const socketIdAmigo = global.usuariosConectados[amigo.usuario] || global.usuariosConectados[amigo.usuario?.toLowerCase()];

      let estaConectado = false;
      if (socketIdAmigo) {
        const socketReal = io.sockets.sockets.get(socketIdAmigo);
        if (socketReal && socketReal.connected) {
          estaConectado = true;
        } else {
          delete global.usuariosConectados[amigo.usuario];
          delete global.usuariosConectados[amigo.usuario?.toLowerCase()];
        }
      }

      let enPartida = false;
      if (estaConectado) {
        for (const salaId in salas) {
          const sala = salas[salaId];
          const estaEnSala = sala.jugadores.some(j => j.id === socketIdAmigo);
          if (estaEnSala && sala.partidaIniciada && !sala.gameOver) {
            enPartida = true;
            break;
          }
        }
      }

      return {
        id: amigo._id,
        usuario: amigo.usuario,
        elo: amigo.elo,
        conectado: estaConectado,
        enPartida: enPartida,
        socketId: estaConectado ? socketIdAmigo : null
      };
    });

    return res.status(200).json({ exito: true, amigos: amigosConEstado });
  } catch (err) {
    console.error("Error al obtener lista de amigos:", err);
    return res.status(500).json({ exito: false });
  }
});

// ==========================================
// SALAS Y LÓGICA DE JUEGO MULTIJUGADOR Y ELO
// ==========================================
const salas = {};

function destruirSala(salaId) {
  if (salas[salaId]) {
    if (salas[salaId].intervalId) {
      clearInterval(salas[salaId].intervalId);
      salas[salaId].intervalId = null;
    }
    delete salas[salaId];
  }
}

function calcularNuevoElo(eloA, eloB, resultadoA, k = 32) {
  const esperadoA = 1 / (1 + Math.pow(10, (eloB - eloA) / 400));
  const esperadoB = 1 / (1 + Math.pow(10, (eloA - eloB) / 400));

  const cambioA = Math.round(k * (resultadoA - esperadoA));
  const cambioB = Math.round(k * ((1 - resultadoA) - esperadoB));

  return {
    cambioA,
    cambioB,
    nuevoEloA: Math.max(100, eloA + cambioA),
    nuevoEloB: Math.max(100, eloB + cambioB)
  };
}

function generarRetoAutomatico(dia) {
  const tiposRetos = [
    {
      titulo: "Duelo de Concentración",
      plantilla: (d) => `Gana ${Math.min(3, Math.ceil(d / 5))} ${Math.ceil(d / 5) === 1 ? 'partida' : 'partidas'} hoy en modo Elo o contra la IA.`,
      recompensa: 10 + (dia * 2)
    },
    {
      titulo: "Cacería en el Tablero",
      plantilla: (d) => `Captura al menos ${5 + (d % 5)} piezas en tus partidas de hoy.`,
      recompensa: 15
    },
    {
      titulo: "Velocidad Mental",
      plantilla: (d) => `Finaliza ${Math.max(1, d % 3)} partida(s) manteniendo el control del tiempo.`,
      recompensa: 20
    },
    {
      titulo: "Desafío Táctico",
      plantilla: (d) => `Gana una partida utilizando piezas Negras en cualquier modalidad.`,
      recompensa: 25
    },
    {
      titulo: "Racha Imparable",
      plantilla: (d) => `Consigue al menos 2 victorias destacadas hoy.`,
      recompensa: 30
    }
  ];

  const tipoIndex = (dia - 1) % tiposRetos.length;
  const retoSeleccionado = tiposRetos[tipoIndex];

  return {
    dia: dia,
    titulo: `${retoSeleccionado.titulo} (Día ${dia})`,
    descripcion: retoSeleccionado.plantilla(dia),
    recompensaElo: retoSeleccionado.recompensa
  };
}

// ==========================================
// PROTOCOLO COMPATIBLE CON APP.TSX / ONLINEMODAL
// ==========================================
if (!global.colaEspera) global.colaEspera = [];

function emitirLobbyStats() {
  const onlineCount = io.sockets.sockets.size;
  const queueCount = global.colaEspera.length;
  const activeRoomsCount = Object.values(salas).filter((s) => s.partidaIniciada && !s.gameOver).length;
  io.emit('lobby_stats', { onlineCount, queueCount, activeRoomsCount });
}

function generarCodigoSala() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'KRN-';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return salas[code] ? generarCodigoSala() : code;
}

function iniciarRelojSala(salaId) {
  const sala = salas[salaId];
  if (!sala || sala.intervalId || sala.tiempoBlancas <= 0) return;

  sala.intervalId = setInterval(async () => {
    const s = salas[salaId];
    if (!s || !s.partidaIniciada || s.gameOver) return;

    if (s.game.turn() === 'w') {
      s.tiempoBlancas = Math.max(0, s.tiempoBlancas - 1);
      if (s.tiempoBlancas === 0) {
        await cerrarPartida(salaId, 'b', 'Tiempo agotado para las Blancas');
        return;
      }
    } else {
      s.tiempoNegras = Math.max(0, s.tiempoNegras - 1);
      if (s.tiempoNegras === 0) {
        await cerrarPartida(salaId, 'w', 'Tiempo agotado para las Negras');
        return;
      }
    }

    io.to(salaId).emit('actualizar_tiempo', {
      tiempoBlancas: s.tiempoBlancas,
      tiempoNegras: s.tiempoNegras,
    });
  }, 1000);
}

async function cerrarPartida(salaId, winner, reason, abandonaSocketId = null) {
  const sala = salas[salaId];
  if (!sala || sala.gameOver) return;
  sala.gameOver = true;
  if (sala.intervalId) {
    clearInterval(sala.intervalId);
    sala.intervalId = null;
  }

  const jW = sala.jugadores.find((j) => j.color === 'w');
  const jB = sala.jugadores.find((j) => j.color === 'b');
  const isShortGame = (sala.historialMovimientos?.length || 0) < 8;
  const isRanked = Boolean(sala.isRankedElo);

  let eloDeltaW = 0;
  let eloDeltaB = 0;
  let coinsW = 0;
  let coinsB = 0;
  let userDocW = null;
  let userDocB = null;

  try {
    if (jW && jB && esObjectIdValido(jW.userId) && esObjectIdValido(jB.userId)) {
      userDocW = await User.findById(jW.userId);
      userDocB = await User.findById(jB.userId);

      if (userDocW && userDocB && !isShortGame) {
        const resW = winner === 'w' ? 1 : winner === 'b' ? 0 : 0.5;
        if (isRanked) {
          const calc = calcularNuevoElo(userDocW.elo, userDocB.elo, resW);
          eloDeltaW = calc.cambioA;
          eloDeltaB = calc.cambioB;
          userDocW.elo = calc.nuevoEloA;
          userDocB.elo = calc.nuevoEloB;
          coinsW = winner === 'w' ? 30 : winner === 'draw' ? 15 : abandonaSocketId === jW.id ? 0 : 10;
          coinsB = winner === 'b' ? 30 : winner === 'draw' ? 15 : abandonaSocketId === jB.id ? 0 : 10;
        }

        userDocW.monedas = (userDocW.monedas ?? 200) + coinsW;
        userDocW.partidasJugadas = (userDocW.partidasJugadas || 0) + 1;
        if (winner === 'w') userDocW.partidasGanadas = (userDocW.partidasGanadas || 0) + 1;
        else if (winner === 'b') userDocW.partidasPerdidas = (userDocW.partidasPerdidas || 0) + 1;
        else userDocW.partidasEmpatadas = (userDocW.partidasEmpatadas || 0) + 1;
        userDocW.historialPartidas.push({
          id: salaId,
          fecha: new Date(),
          oponente: userDocB.usuario,
          resultado: winner === 'w' ? '1-0' : winner === 'b' ? '0-1' : '1/2-1/2',
          precision: 85,
          movimientos: sala.historialMovimientos || [],
        });
        if (userDocW.historialPartidas.length > 30) {
          userDocW.historialPartidas = userDocW.historialPartidas.slice(-30);
        }
        await userDocW.save();

        userDocB.monedas = (userDocB.monedas ?? 200) + coinsB;
        userDocB.partidasJugadas = (userDocB.partidasJugadas || 0) + 1;
        if (winner === 'b') userDocB.partidasGanadas = (userDocB.partidasGanadas || 0) + 1;
        else if (winner === 'w') userDocB.partidasPerdidas = (userDocB.partidasPerdidas || 0) + 1;
        else userDocB.partidasEmpatadas = (userDocB.partidasEmpatadas || 0) + 1;
        userDocB.historialPartidas.push({
          id: salaId,
          fecha: new Date(),
          oponente: userDocW.usuario,
          resultado: winner === 'b' ? '1-0' : winner === 'w' ? '0-1' : '1/2-1/2',
          precision: 85,
          movimientos: sala.historialMovimientos || [],
        });
        if (userDocB.historialPartidas.length > 30) {
          userDocB.historialPartidas = userDocB.historialPartidas.slice(-30);
        }
        await userDocB.save();
      }
    }
  } catch (err) {
    console.error('Error al cerrar partida:', err);
  }

  if (jW) {
    io.to(jW.id).emit('partida_finalizada', {
      winner,
      myColor: 'w',
      reason,
      eloDelta: eloDeltaW,
      coinsEarned: coinsW,
      isShortGame,
      isRankedElo: isRanked,
      usuario: userDocW ? formatearUsuarioAppTsx(userDocW) : undefined,
    });
  }
  if (jB) {
    io.to(jB.id).emit('partida_finalizada', {
      winner,
      myColor: 'b',
      reason,
      eloDelta: eloDeltaB,
      coinsEarned: coinsB,
      isShortGame,
      isRankedElo: isRanked,
      usuario: userDocB ? formatearUsuarioAppTsx(userDocB) : undefined,
    });
  }

  await PartidaActiva.deleteOne({ salaId }).catch(() => {});
  sala.historialMovimientos = [];
  setTimeout(() => {
    if (salas[salaId] && salas[salaId].gameOver) {
      destruirSala(salaId);
    }
  }, 60 * 1000);
  emitirLobbyStats();
}

function emitirPartidaEncontrada(salaId, reconnected = false) {
  const sala = salas[salaId];
  if (!sala) return;
  const jugadoresPayload = sala.jugadores.map((j) => ({
    userId: String(j.userId || j.id),
    username: j.usuario,
    elo: j.elo || 1000,
    color: j.color,
    frame: j.frame || 'acero',
    emblem: j.emblem || null,
    pieceSet: j.pieceSet || 'madera',
    trailVfx: j.trailVfx || 'humo',
    captureVfx: j.captureVfx || 'cristal',
    connected: j.connected !== false,
  }));

  sala.jugadores.forEach((j) => {
    io.to(j.id).emit('partida_encontrada', {
      sala: salaId,
      isRankedElo: Boolean(sala.isRankedElo),
      miColor: j.color,
      fen: sala.game.fen(),
      tiempoBlancas: sala.tiempoBlancas,
      tiempoNegras: sala.tiempoNegras,
      increment: sala.incremento || 0,
      jugadores: jugadoresPayload,
      moves: sala.historialMovimientos || [],
      reconnected,
    });
  });
}

io.on('connection', async (socket) => {
  const token = socket.handshake?.auth?.token;
  let authUser = null;
  if (esObjectIdValido(token)) {
    authUser = await User.findById(token).select('usuario elo').lean().catch(() => null);
  }

  socket.data.userId = authUser ? String(authUser._id) : token || socket.id;
  socket.data.username = authUser?.usuario || 'Jugador';
  socket.data.elo = authUser?.elo || 1000;

  emitirLobbyStats();

  socket.on('verificar_partida_activa', () => {
    for (const salaId in salas) {
      const s = salas[salaId];
      if (s.gameOver || !s.partidaIniciada) continue;
      const idx = s.jugadores.findIndex((j) => String(j.userId) === String(socket.data.userId));
      if (idx !== -1) {
        const oldId = s.jugadores[idx].id;
        if (global.temporizadoresDesconexion[oldId]) {
          clearTimeout(global.temporizadoresDesconexion[oldId]);
          delete global.temporizadoresDesconexion[oldId];
        }
        s.jugadores[idx].id = socket.id;
        s.jugadores[idx].connected = true;
        socket.join(salaId);
        emitirPartidaEncontrada(salaId, true);
        io.to(salaId).emit('estado_conexion_sala', { status: 'all_connected' });
        return;
      }
    }
  });

  socket.on('buscar_partida_elo', async (data = {}) => {
    try {
      const tiempo = Number(data.tiempo ?? 600);
      const incremento = Number(data.incremento ?? 0);

      if (esObjectIdValido(socket.data.userId)) {
        const fresh = await User.findById(socket.data.userId).select('usuario elo').lean().catch(() => null);
        if (fresh) {
          socket.data.username = fresh.usuario;
          socket.data.elo = fresh.elo || 1000;
        }
      }

      global.colaEspera = global.colaEspera.filter(
        (item) => item.socketId !== socket.id && String(item.userId) !== String(socket.data.userId)
      );

      const oppIdx = global.colaEspera.findIndex(
        (item) =>
          String(item.userId) !== String(socket.data.userId) &&
          item.tiempo === tiempo &&
          item.incremento === incremento &&
          Math.abs((item.elo || 1000) - socket.data.elo) <= 400
      );

      if (oppIdx !== -1) {
        const opp = global.colaEspera.splice(oppIdx, 1)[0];
        const salaId = `ELO_${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

        salas[salaId] = {
          isRankedElo: true,
          jugadores: [
            {
              id: opp.socketId,
              userId: opp.userId,
              usuario: opp.username,
              elo: opp.elo,
              color: 'w',
              frame: opp.frame || 'acero',
              emblem: opp.emblem || null,
              pieceSet: opp.pieceSet || 'madera',
              trailVfx: opp.trailVfx || 'humo',
              captureVfx: opp.captureVfx || 'cristal',
              connected: true,
            },
            {
              id: socket.id,
              userId: socket.data.userId,
              usuario: socket.data.username,
              elo: socket.data.elo,
              color: 'b',
              frame: data.frame || 'acero',
              emblem: limpiarEmblema(data.emblem),
              pieceSet: data.pieceSet || 'madera',
              trailVfx: data.trailVfx || 'humo',
              captureVfx: data.captureVfx || 'cristal',
              connected: true,
            },
          ],
          game: new Chess(),
          partidaIniciada: true,
          tiempoBlancas: tiempo,
          tiempoNegras: tiempo,
          tiempoBlancasOriginal: tiempo,
          incremento,
          historialMovimientos: [],
          intervalId: null,
          gameOver: false,
        };

        const oppSock = io.sockets.sockets.get(opp.socketId);
        if (oppSock) oppSock.join(salaId);
        socket.join(salaId);

        emitirPartidaEncontrada(salaId, false);
        iniciarRelojSala(salaId);
        emitirLobbyStats();
      } else {
        global.colaEspera.push({
          socketId: socket.id,
          userId: socket.data.userId,
          username: socket.data.username,
          elo: socket.data.elo,
          tiempo,
          incremento,
          frame: data.frame || 'acero',
          emblem: limpiarEmblema(data.emblem),
          pieceSet: data.pieceSet || 'madera',
          trailVfx: data.trailVfx || 'humo',
          captureVfx: data.captureVfx || 'cristal',
        });
        socket.emit('buscando_elo', { enCola: true, queueCount: global.colaEspera.length });
        emitirLobbyStats();
      }
    } catch (err) {
      console.error('Error en buscar_partida_elo:', err);
      socket.emit('error_sala', 'Error interno al buscar rival.');
    }
  });

  socket.on('cancelar_busqueda_elo', () => {
    global.colaEspera = global.colaEspera.filter((i) => i.socketId !== socket.id);
    socket.emit('buscando_elo', { enCola: false, queueCount: global.colaEspera.length });
    emitirLobbyStats();
  });

  socket.on('crear_sala_privada', (data = {}) => {
    const tiempo = Number(data.tiempo ?? 600);
    const incremento = Number(data.incremento ?? 0);
    const salaId = generarCodigoSala();

    salas[salaId] = {
      isRankedElo: false,
      jugadores: [
        {
          id: socket.id,
          userId: socket.data.userId,
          usuario: socket.data.username,
          elo: socket.data.elo,
          color: 'w',
          frame: data.frame || 'acero',
          emblem: limpiarEmblema(data.emblem),
          pieceSet: data.pieceSet || 'madera',
          trailVfx: data.trailVfx || 'humo',
          captureVfx: data.captureVfx || 'cristal',
          connected: true,
        },
      ],
      game: new Chess(),
      partidaIniciada: false,
      tiempoBlancas: tiempo,
      tiempoNegras: tiempo,
      tiempoBlancasOriginal: tiempo,
      incremento,
      historialMovimientos: [],
      intervalId: null,
      gameOver: false,
    };

    socket.join(salaId);
    socket.emit('sala_privada_creada', { sala: salaId });
    emitirLobbyStats();
  });

  socket.on('unirse_sala_privada', (data = {}) => {
    const salaId = String(data.sala || '').trim().toUpperCase();
    const sala = salas[salaId];

    if (!sala) {
      socket.emit('error_sala', 'No existe ninguna sala con ese código.');
      return;
    }
    if (sala.partidaIniciada || sala.jugadores.length >= 2) {
      socket.emit('error_sala', 'La sala ya está llena o la partida ya comenzó.');
      return;
    }
    if (String(sala.jugadores[0].userId) === String(socket.data.userId)) {
      socket.emit('error_sala', 'No puedes unirte a tu propia sala con la misma cuenta.');
      return;
    }

    sala.jugadores.push({
      id: socket.id,
      userId: socket.data.userId,
      usuario: socket.data.username,
      elo: socket.data.elo,
      color: 'b',
      frame: data.frame || 'acero',
      emblem: limpiarEmblema(data.emblem),
      pieceSet: data.pieceSet || 'madera',
      trailVfx: data.trailVfx || 'humo',
      captureVfx: data.captureVfx || 'cristal',
      connected: true,
    });
    sala.partidaIniciada = true;

    socket.join(salaId);
    emitirPartidaEncontrada(salaId, false);
    iniciarRelojSala(salaId);
    emitirLobbyStats();
  });

  socket.on('actualizar_cosmeticos_sala', (data = {}) => {
    const sala = salas[data.sala];
    if (!sala) return;
    const j = sala.jugadores.find((p) => p.id === socket.id);
    if (!j) return;
    if (data.frame) j.frame = data.frame;
    if (Object.prototype.hasOwnProperty.call(data, 'emblem')) {
      j.emblem = limpiarEmblema(data.emblem);
    }
    if (data.pieceSet) j.pieceSet = data.pieceSet;
    if (data.trailVfx) j.trailVfx = data.trailVfx;
    if (data.captureVfx) j.captureVfx = data.captureVfx;

    socket.to(data.sala).emit('cosmeticos_oponente_actualizados', {
      color: j.color,
      frame: j.frame,
      emblem: j.emblem,
      pieceSet: j.pieceSet,
      trailVfx: j.trailVfx,
      captureVfx: j.captureVfx,
    });
  });

  socket.on('jugada', async (data = {}) => {
    try {
      const salaId = data.sala;
      const sala = salas[salaId];
      if (!sala || sala.gameOver || !sala.partidaIniciada) return;

      const jugador = sala.jugadores.find((j) => j.id === socket.id);
      if (!jugador || jugador.color !== sala.game.turn()) return;

      const from = data.from || data.move?.from;
      const to = data.to || data.move?.to;
      const promotion = data.promotion || data.move?.promotion || 'q';

      const moveRes = sala.game.move({ from, to, promotion });
      if (!moveRes) return;

      if (sala.tiempoBlancasOriginal > 0 && sala.incremento > 0) {
        if (moveRes.color === 'w') sala.tiempoBlancas += sala.incremento;
        else sala.tiempoNegras += sala.incremento;
      }

      const moveRecord = {
        san: moveRes.san,
        from: moveRes.from,
        to: moveRes.to,
        promotion: moveRes.promotion,
        color: moveRes.color,
        piece: moveRes.piece,
        fen: sala.game.fen(),
      };
      sala.historialMovimientos.push(moveRecord);

      io.to(salaId).emit('jugada_confirmada', {
        move: moveRecord,
        captured: Boolean(moveRes.captured),
        promoted: Boolean(moveRes.promotion),
        isCastle: moveRes.flags.includes('k') || moveRes.flags.includes('q'),
        inCheck: sala.game.inCheck(),
        isCheckmate: sala.game.isCheckmate(),
        trailVfx: data.trailVfx || jugador.trailVfx,
        captureVfx: data.captureVfx || jugador.captureVfx,
        pieceSet: data.pieceSet || jugador.pieceSet,
        frame: data.frame || jugador.frame,
        emblem: Object.prototype.hasOwnProperty.call(data, 'emblem') ? limpiarEmblema(data.emblem) : jugador.emblem,
        tiempoBlancas: sala.tiempoBlancas,
        tiempoNegras: sala.tiempoNegras,
        clearPendingDraw: true,
      });

      if (sala.game.isCheckmate()) {
        await cerrarPartida(salaId, moveRes.color, 'Jaque mate en el tablero');
      } else if (sala.game.isDraw()) {
        await cerrarPartida(salaId, 'draw', 'Tablas reglamentarias');
      }
    } catch (err) {
      console.error('Error en jugada:', err);
    }
  });

  socket.on('enviar_mensaje', (data = {}) => {
    const sala = salas[data.sala];
    if (!sala || !data.texto || !String(data.texto).trim()) return;
    const j = sala.jugadores.find((p) => p.id === socket.id);
    io.to(data.sala).emit('recibir_mensaje', {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      username: j?.usuario || socket.data.username,
      texto: String(data.texto).trim().slice(0, 200),
      hora: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
  });

  socket.on('enviar_emote', (data = {}) => {
    if (data.sala && data.emote) {
      socket.to(data.sala).emit('recibir_emote', data.emote);
    }
  });

  socket.on('ofrecer_tablas', (data = {}) => {
    const sala = salas[data.sala];
    if (!sala || sala.gameOver) return;
    const j = sala.jugadores.find((p) => p.id === socket.id);
    socket.to(data.sala).emit('recibir_oferta_tablas', { de: j?.usuario || 'Tu rival' });
    socket.emit('estado_tablas', { pendingFromMe: true });
  });

  socket.on('responder_tablas', async (data = {}) => {
    const sala = salas[data.sala];
    if (!sala || sala.gameOver) return;
    if (data.aceptado) {
      await cerrarPartida(data.sala, 'draw', 'Tablas por mutuo acuerdo');
    } else {
      io.to(data.sala).emit('tablas_rechazadas');
      socket.to(data.sala).emit('notificacion_sala', 'Tu rival rechazó las tablas.');
    }
  });

  socket.on('rendirse', async (data = {}) => {
    const sala = salas[data.sala];
    if (!sala || sala.gameOver) return;
    const perdedor = sala.jugadores.find((j) => j.id === socket.id);
    const ganadorColor = perdedor?.color === 'w' ? 'b' : 'w';
    await cerrarPartida(data.sala, ganadorColor, 'Rendición', socket.id);
  });
socket.on('rechazar_revancha', (data = {}) => {
  const salaId = data.sala;
  const sala = salas[salaId];
  if (!sala) return;

  if (sala.revanchaVotes) {
    sala.revanchaVotes.clear();
  }

  const j = sala.jugadores.find((p) => p.id === socket.id);
  socket.to(salaId).emit('revancha_rechazada', {
    de: j?.usuario || socket.data.username || 'Tu rival',
  });
});
  socket.on('solicitar_revancha', (data = {}) => {
    const sala = salas[data.sala];
    if (!sala) return;
    const j = sala.jugadores.find((p) => p.id === socket.id);
    sala.revanchaVotes = sala.revanchaVotes || new Set();
    sala.revanchaVotes.add(socket.id);

    if (sala.revanchaVotes.size >= 2 && sala.jugadores.length === 2) {
      sala.game = new Chess();
      sala.gameOver = false;
      sala.historialMovimientos = [];
      sala.revanchaVotes.clear();
      const tmp = sala.jugadores[0].color;
      sala.jugadores[0].color = sala.jugadores[1].color;
      sala.jugadores[1].color = tmp;
      sala.tiempoBlancas = sala.tiempoBlancasOriginal;
      sala.tiempoNegras = sala.tiempoBlancasOriginal;
      emitirPartidaEncontrada(data.sala, false);
      iniciarRelojSala(data.sala);
    } else {
      socket.to(data.sala).emit('oponente_quiere_revancha', { de: j?.usuario || 'Tu rival' });
    }
  });

 socket.on('salir_sala', async (data = {}) => {
  const salaId = data.sala;
  const sala = salas[salaId];
  if (!sala) return;

  const j = sala.jugadores.find((p) => p.id === socket.id);

if (sala.partidaIniciada && !sala.gameOver) {
    await cerrarPartida(salaId, j?.color === 'w' ? 'b' : 'w', 'Abandono de sala', socket.id);
  } else if (sala.gameOver) {
    if (sala.revanchaVotes) {
      sala.revanchaVotes.clear();
    }
    socket.to(salaId).emit('revancha_rechazada', {
      de: j?.usuario || socket.data.username || 'Tu rival',
    });
  }

  destruirSala(salaId);
  socket.leave(salaId);
  emitirLobbyStats();
});

  socket.on('disconnect', () => {
    global.colaEspera = global.colaEspera.filter((i) => i.socketId !== socket.id);
    for (const salaId in salas) {
      const sala = salas[salaId];
      const j = sala.jugadores.find((p) => p.id === socket.id);
      if (!j) continue;

      if (sala.partidaIniciada && !sala.gameOver) {
        j.connected = false;
        io.to(salaId).emit('estado_conexion_sala', {
          status: 'opponent_disconnected',
          username: j.usuario,
          color: j.color,
          secondsLeft: 30,
        });
        global.temporizadoresDesconexion[socket.id] = setTimeout(async () => {
          if (salas[salaId] && !salas[salaId].gameOver) {
            await cerrarPartida(salaId, j.color === 'w' ? 'b' : 'w', 'Desconexión del oponente', socket.id);
            destruirSala(salaId);
          }
          delete global.temporizadoresDesconexion[socket.id];
        }, 30000);
      } else if (!sala.partidaIniciada) {
        destruirSala(salaId);
      }
    }
    emitirLobbyStats();
  });
});

// ==========================================
// RUTAS COMPATIBLES CON APP.TSX (TIENDA, PERFIL, BOTS Y PRUEBAS)
// ==========================================
const BOT_REWARDS_SERVER = {
  principiante: 50,
  intermedio: 100,
  avanzado: 200,
  maestro: 300,
};

// Catálogo base sincronizado con gameData.ts (se actualiza automáticamente si configuras FRONTEND_GAMEDATA_URL)
const CATALOGO_TIENDA_COMPAT = {
  // Marcos
  'frame:acero': { price: 0, minElo: 0 },
  'frame:caballero': { price: 200, minElo: 0 },
  'frame:hielo': { price: 350, minElo: 0 },
  'frame:fuego': { price: 450, minElo: 1100 },
  'frame:rayo': { price: 650, minElo: 1250 },
  'frame:cyberpunk': { price: 800, minElo: 1350 },
  'frame:realeza': { price: 1000, minElo: 1450 },
  'frame:leyenda': { price: 1300, minElo: 1650 },
  // Piezas
  'pieceSet:madera': { price: 0, minElo: 0 },
  'pieceSet:clasico': { price: 150, minElo: 0 },
  'pieceSet:medieval': { price: 300, minElo: 0 },
  'pieceSet:cristal': { price: 500, minElo: 1150 },
  'pieceSet:neon': { price: 750, minElo: 1300 },
  'pieceSet:real': { price: 950, minElo: 1450 },
  // Estelas
  'trailVfx:ninguno': { price: 0, minElo: 0 },
  'trailVfx:humo': { price: 0, minElo: 0 },
  'trailVfx:estrellas': { price: 200, minElo: 0 },
  'trailVfx:fuego': { price: 450, minElo: 1100 },
  'trailVfx:neon': { price: 750, minElo: 1300 },
  // Capturas
  'captureVfx:cristal': { price: 0, minElo: 0 },
  'captureVfx:pixeles': { price: 250, minElo: 0 },
  'captureVfx:fuego': { price: 350, minElo: 0 },
  'captureVfx:rayo': { price: 600, minElo: 1200 },
  'captureVfx:portal': { price: 800, minElo: 1300 },
  // Tableros
  'boardTheme:madera': { price: 0, minElo: 0 },
  'boardTheme:marmol': { price: 500, minElo: 1150 },
  'boardTheme:blueprint': { price: 650, minElo: 1250 },
  'boardTheme:espacial': { price: 900, minElo: 1400 },
  // Relojes
  'clockStyle:mecanico': { price: 0, minElo: 0 },
  'clockStyle:arena': { price: 200, minElo: 0 },
  'clockStyle:neon': { price: 300, minElo: 0 },
  'clockStyle:oro': { price: 350, minElo: 0 },
  'clockStyle:cuantico': { price: 550, minElo: 1150 },
  'clockStyle:holografico': { price: 700, minElo: 1250 },
  'clockStyle:titanio': { price: 950, minElo: 1400 },
};

async function cargarCatalogoDesdeFrontend() {
  const url = process.env.FRONTEND_GAMEDATA_URL;
  if (!url) return 0;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const code = await res.text();
    const regex = /item\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'[^']*'\s*,\s*(\d+)\s*,\s*(\d+)/g;
    let match;
    let count = 0;
    while ((match = regex.exec(code)) !== null) {
      const [, category, id, price, minElo] = match;
      CATALOGO_TIENDA_COMPAT[`${category}:${id}`] = {
        price: Number(price),
        minElo: Number(minElo),
      };
      count++;
    }
    console.log(`✅ Catálogo sincronizado automáticamente desde GitHub (${count} ítems)`);
    return count;
  } catch (err) {
    console.error('⚠️ No se pudo sincronizar el catálogo desde GitHub (usando respaldo local):', err.message);
    return 0;
  }
}

cargarCatalogoDesdeFrontend();

// Endpoint opcional para recargar el catálogo desde GitHub sin reiniciar Render
app.post('/api/shop/sync-catalog', async (req, res) => {
  const count = await cargarCatalogoDesdeFrontend();
  return res.status(200).json({
    exito: true,
    sincronizadosDesdeGithub: count,
    totalEnCatalogo: Object.keys(CATALOGO_TIENDA_COMPAT).length,
  });
});

function extraerTokenBearer(req) {
  const auth = String(req.headers.authorization || '');
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

function formatearUsuarioAppTsx(u) {
  return {
    id: String(u._id),
    username: u.usuario,
    email: u.email,
    elo: u.elo ?? 1000,
    coins: u.monedas ?? 200,
    wins: u.partidasGanadas || 0,
    losses: u.partidasPerdidas || 0,
    draws: u.partidasEmpatadas || 0,
    unlockedIds: Array.isArray(u.cosmeticosComprados)
  ? Array.from(new Set([
      ...u.cosmeticosComprados,
      ...u.cosmeticosComprados.map((k) => String(k).includes(':') ? String(k).split(':')[1] : String(k))
    ]))
  : [],
    botsVencidos: Array.isArray(u.botsVencidos) ? u.botsVencidos : [],
    equipped: u.cosmeticosEquipados || {},
    historialPartidas: Array.isArray(u.historialPartidas) ? u.historialPartidas : [],
    anunciosVistosHoy: u.fechaUltimoAnuncio === obtenerFechaHoyMexico() ? (u.anunciosVistosHoy || 0) : 0,
    coachUsadosHoy: u.coachFechaUltimoUso === obtenerFechaHoyMexico() ? (u.coachUsadosHoy || 0) : 0,
    esPro: Boolean(u.esPro),
    retoNivel: u.retoIA?.nivel || 1,
    retoRacha: u.retoIA?.racha || 0,
    fechaUltimoAnuncio: u.fechaUltimoAnuncio || '',
    history: Array.isArray(u.historialPartidas)
      ? u.historialPartidas.map((h, idx) => ({
          id: String(h.id || idx),
          date: h.fecha || new Date().toISOString(),
          opponent: h.oponente || 'Rival',
          result: h.resultado || '1/2-1/2',
          eloChange: 0,
          movesCount: Array.isArray(h.movimientos) ? h.movimientos.length : 0,
        }))
      : [],
  };
}

app.get('/api/auth/me', async (req, res) => {
  try {
    const userId = extraerTokenBearer(req);
    if (!esObjectIdValido(userId)) {
      return res.status(401).json({ exito: false, mensaje: 'Sesión no válida.' });
    }
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });
    return res.status(200).json({ exito: true, usuario: formatearUsuarioAppTsx(user) });
  } catch (err) {
    console.error('Error en /api/auth/me:', err);
    return res.status(500).json({ exito: false, mensaje: 'Error interno.' });
  }
});

app.post('/api/shop/buy', async (req, res) => {
  try {
    const userId = extraerTokenBearer(req);
    if (!esObjectIdValido(userId)) {
      return res.status(401).json({ exito: false, mensaje: 'Inicia sesión con una cuenta registrada para comprar.' });
    }

    const { category, itemId } = req.body || {};
    const cat = String(category || '').trim();
    const id = String(itemId || '').trim();
    const itemKey = `${cat}:${id}`;

    if (!cat || !id) {
      return res.status(400).json({ exito: false, mensaje: 'Artículo inválido.' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });
    }

    if (!Array.isArray(user.cosmeticosComprados)) user.cosmeticosComprados = [];
    if (!user.cosmeticosEquipados || typeof user.cosmeticosEquipados !== 'object') {
      user.cosmeticosEquipados = {};
    }

    const info = CATALOGO_TIENDA_COMPAT[itemKey] || { price: 200, minElo: 0 };
    const eloActual = user.elo ?? 1000;
    const monedasActuales = user.monedas ?? 200;

    if (!user.cosmeticosComprados.includes(itemKey) && !user.cosmeticosComprados.includes(id)) {
      if (eloActual < info.minElo) {
        return res.status(400).json({
          exito: false,
          mensaje: `Necesitas ${info.minElo} Elo para desbloquear este artículo.`,
          usuario: formatearUsuarioAppTsx(user),
        });
      }
      if (monedasActuales < info.price) {
        return res.status(400).json({
          exito: false,
          mensaje: `Te faltan ${info.price - monedasActuales} monedas.`,
          usuario: formatearUsuarioAppTsx(user),
        });
      }
      user.monedas = monedasActuales - info.price;
     user.cosmeticosComprados.push(itemKey);
if (!user.cosmeticosComprados.includes(id)) {
  user.cosmeticosComprados.push(id);
}
    }

    user.cosmeticosEquipados[cat] = id;
    user.markModified('cosmeticosEquipados');
    await user.save();

    return res.status(200).json({
      exito: true,
      mensaje: '¡Compra y equipamiento exitosos!',
      usuario: formatearUsuarioAppTsx(user),
    });
  } catch (err) {
    console.error('Error en /api/shop/buy:', err);
    return res.status(500).json({ exito: false, mensaje: 'Error interno al procesar la compra.' });
  }
});

app.post('/api/profile/cosmetics', async (req, res) => {
  try {
    const userId = extraerTokenBearer(req);
    if (!esObjectIdValido(userId)) {
      return res.status(401).json({ exito: false, mensaje: 'Sesión inválida.' });
    }
    const { equipped } = req.body || {};
    if (!equipped || typeof equipped !== 'object') {
      return res.status(400).json({ exito: false, mensaje: 'Datos de equipamiento inválidos.' });
    }

    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });

    if (!user.cosmeticosEquipados || typeof user.cosmeticosEquipados !== 'object') {
      user.cosmeticosEquipados = {};
    }
    Object.assign(user.cosmeticosEquipados, equipped);
    user.markModified('cosmeticosEquipados');
    await user.save();

    return res.status(200).json({ exito: true, usuario: formatearUsuarioAppTsx(user) });
  } catch (err) {
    console.error('Error en /api/profile/cosmetics:', err);
    return res.status(500).json({ exito: false, mensaje: 'Error interno al equipar.' });
  }
});

app.post('/api/rewards/bot-win', async (req, res) => {
  try {
    const userId = extraerTokenBearer(req);
    if (!esObjectIdValido(userId)) {
      return res.status(401).json({ exito: false, mensaje: 'Sesión inválida.' });
    }
    const diff = String(req.body?.difficulty || '').trim();
    const reward = BOT_REWARDS_SERVER[diff];
    if (!reward) {
      return res.status(400).json({ exito: false, mensaje: 'Dificultad inválida.' });
    }

    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });

    const vencidos = Array.isArray(user.botsVencidos) ? user.botsVencidos : [];
    if (vencidos.includes(diff)) {
      return res.status(200).json({
        exito: true,
        alreadyClaimed: true,
        coinsEarned: 0,
        usuario: formatearUsuarioAppTsx(user),
      });
    }

    user.botsVencidos = [...vencidos, diff];
    user.monedas = (user.monedas ?? 200) + reward;
    await user.save();

    return res.status(200).json({
      exito: true,
      alreadyClaimed: false,
      coinsEarned: reward,
      usuario: formatearUsuarioAppTsx(user),
    });
  } catch (err) {
    console.error('Error en /api/rewards/bot-win:', err);
    return res.status(500).json({ exito: false, mensaje: 'Error interno en recompensa de bot.' });
  }
});

function obtenerFechaHoyMexico() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date()); // Devuelve "YYYY-MM-DD"
}

app.post('/api/rewards/watch-ad', async (req, res) => {
  try {
    const userId = extraerTokenBearer(req);
    if (!esObjectIdValido(userId)) {
      return res.status(401).json({ exito: false, mensaje: 'Inicia sesión para reclamar recompensas.' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });
    }

    const hoy = obtenerFechaHoyMexico();
    const LIMITE_DIARIO = 5;

    // Reiniciar contador si es un nuevo día
    if (user.fechaUltimoAnuncio !== hoy) {
      user.anunciosVistosHoy = 0;
      user.fechaUltimoAnuncio = hoy;
    }

    if (user.anunciosVistosHoy >= LIMITE_DIARIO) {
      return res.status(400).json({
        exito: false,
        mensaje: 'Ya abriste tus 5 cofres de anuncios hoy. ¡Vuelve mañana!',
        anunciosVistosHoy: user.anunciosVistosHoy,
        limiteDiario: LIMITE_DIARIO,
      });
    }

    user.anunciosVistosHoy += 1;
    const esCofreFinal = user.anunciosVistosHoy === LIMITE_DIARIO;
    const coinsEarned = esCofreFinal ? 35 : 10;

    user.monedas = (user.monedas ?? 200) + coinsEarned;
    await user.save();

    return res.status(200).json({
      exito: true,
      mensaje: esCofreFinal
        ? `¡Cofre Dorado abierto! Ganaste +${coinsEarned} monedas.`
        : `¡Anuncio completado! Ganaste +${coinsEarned} monedas.`,
      coinsEarned,
      anunciosVistosHoy: user.anunciosVistosHoy,
      limiteDiario: LIMITE_DIARIO,
      esCofreFinal,
      usuario: formatearUsuarioAppTsx(user),
    });
  } catch (err) {
    console.error('Error en /api/rewards/watch-ad:', err);
    return res.status(500).json({ exito: false, mensaje: 'Error interno al acreditar recompensa.' });
  }
});

app.post('/api/profile/test-coins', async (req, res) => {
  try {
    const userId = extraerTokenBearer(req);
    if (!esObjectIdValido(userId)) return res.status(401).json({ exito: false });
    const user = await User.findById(userId);
    if (!user || String(user.usuario || '').trim().toLowerCase() !== 'jugador1') {
      return res.status(403).json({ exito: false, mensaje: 'Solo disponible para jugador1.' });
    }
    user.monedas = (user.monedas ?? 200) + 500;
    await user.save();
    return res.status(200).json({ exito: true, usuario: formatearUsuarioAppTsx(user) });
  } catch (err) {
    return res.status(500).json({ exito: false });
  }
});

app.post('/api/profile/test-elo', async (req, res) => {
  try {
    const userId = extraerTokenBearer(req);
    if (!esObjectIdValido(userId)) return res.status(401).json({ exito: false });
    const user = await User.findById(userId);
    if (!user || String(user.usuario || '').trim().toLowerCase() !== 'jugador1') {
      return res.status(403).json({ exito: false, mensaje: 'Solo disponible para jugador1.' });
    }
    const delta = Number(req.body?.delta || 250);
    user.elo = Math.min(3000, (user.elo ?? 1000) + delta);
    await user.save();
    return res.status(200).json({ exito: true, usuario: formatearUsuarioAppTsx(user) });
  } catch (err) {
    return res.status(500).json({ exito: false });
  }
});

// ==========================================
// ASISTENTE IA GRATUITO (GEMINI API + ANTI-SPAM)
// ==========================================
const historialPeticionesIA = new Map();

function verificarLimiteIA(ip) {
  const ahora = Date.now();
  const registro = historialPeticionesIA.get(ip) || { minuto: [], hora: [] };

  // Limpiar marcas de tiempo vencidas (60 s y 1 hora)
  registro.minuto = registro.minuto.filter((t) => ahora - t < 60 * 1000);
  registro.hora = registro.hora.filter((t) => ahora - t < 60 * 60 * 1000);

  if (registro.minuto.length >= 8) {
    return 'Estás enviando preguntas muy rápido. Espera unos segundos antes de volver a consultar.';
  }
  if (registro.hora.length >= 60) {
    return 'Alcanzaste el límite de 60 consultas por hora. Intenta de nuevo más tarde.';
  }

  registro.minuto.push(ahora);
  registro.hora.push(ahora);
  historialPeticionesIA.set(ip, registro);

  // Evitar crecimiento indefinido en memoria
  if (historialPeticionesIA.size > 2000) {
    const primeraClave = historialPeticionesIA.keys().next().value;
    historialPeticionesIA.delete(primeraClave);
  }

  return null;
}

app.post('/api/assistant', async (req, res) => {
  try {
    const ipCliente =
      String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'anon')
        .split(',')[0]
        .trim();

    const errorLimite = verificarLimiteIA(ipCliente);
    if (errorLimite) {
      return res.status(429).json({
        exito: false,
        mensaje: errorLimite,
      });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        exito: false,
        mensaje: 'El asistente IA aún no tiene configurada GEMINI_API_KEY en el servidor.',
      });
    }

    const { message, history = [], context = {} } = req.body || {};
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ exito: false, mensaje: 'Mensaje inválido.' });
    }

    const systemPrompt = `Eres el asistente integrado de "Krono Chess", una aplicación de ajedrez online y contra IA.
Contexto actual del jugador:
- Vista: ${context.activeView || 'menú'}
- Modo: ${context.gameMode || 'ai'}
- Elo actual: ${context.elo ?? 1000}
- Monedas: ${context.coins ?? 200}

Reglas de Krono Chess que debes conocer:
- Elo inicial: 1000. Solo cambian Elo las partidas públicas del Lobby Online de al menos 4 jugadas completas (8 medios movimientos). Los bots y salas privadas no cambian Elo.
- Monedas: se inicia con 200. Se ganan en partidas públicas (+30 victoria, +15 tablas, +10 derrota completa, 0 abandono) y al vencer bots. Los cosméticos comprados se conservan para siempre aunque luego baje el Elo.
- Análisis: botones Atrás/Adelante debajo del tablero muestran errores, mejores jugadas y una flecha cian.

Instrucciones:
- Responde en español, de forma breve, clara y amigable (máximo 3 párrafos cortos).
- Responde dudas sobre Krono Chess y también consejos o reglas de ajedrez.`;

    const contents = [
      ...history.slice(-6).map((m) => ({
        role: m.role === 'user' ? 'user' : 'model',
        parts: [{ text: String(m.text || '').slice(0, 800) }],
      })),
      {
        role: 'user',
        parts: [{ text: message.slice(0, 800) }],
      },
    ];

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: {
            temperature: 0.6,
            maxOutputTokens: 450,
          },
        }),
      }
    );

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({
        exito: false,
        mensaje: data?.error?.message || 'Límite gratuito alcanzado temporalmente. Intenta en unos segundos.',
      });
    }

    const reply =
      data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ||
      'No pude generar una respuesta en este momento.';

    return res.status(200).json({ exito: true, reply });
  } catch (error) {
    console.error('Error en /api/assistant:', error);
    return res.status(500).json({
      exito: false,
      mensaje: 'Error interno al consultar el asistente IA.',
    });
  }
});
// ==========================================
// RETOS ADAPTATIVOS CON IA (GEMINI + RESPALDO LOCAL)
// ==========================================
const RETOS_RESPALDO = [
  {
    titulo: 'Calentamiento Táctico',
    descripcion: 'Vence a la IA manteniendo el control del centro y evitando dejar piezas sin defensa.',
  },
  {
    titulo: 'Defensa Sólida',
    descripcion: 'Juega con paciencia, protege a tu rey y aprovecha el primer error posicional de tu rival.',
  },
  {
    titulo: 'Presión Constante',
    descripcion: 'Desarrolla tus piezas rápido y busca crear amenazas antes de que el bot se enroque.',
  },
  {
    titulo: 'Duelo de Estrategas',
    descripcion: 'Domina el medio juego y convierte una pequeña ventaja de material en victoria.',
  },
  {
    titulo: 'Maestro del Reloj',
    descripcion: 'Gana la partida administrando tu tiempo con precisión bajo mayor presión.',
  },
];

function calcularParametrosReto(nivel) {
  const n = Math.max(1, Number(nivel) || 1);
  let botDifficulty = 'principiante';
  let tiempoSegundos = 600;

  if (n >= 2 && n <= 3) {
    botDifficulty = 'intermedio';
    tiempoSegundos = 600;
  } else if (n >= 4 && n <= 5) {
    botDifficulty = 'intermedio';
    tiempoSegundos = 420;
  } else if (n >= 6 && n <= 8) {
    botDifficulty = 'avanzado';
    tiempoSegundos = 420;
  } else if (n >= 9) {
    botDifficulty = 'maestro';
    tiempoSegundos = 300;
  }

  const colorJugador = n % 2 === 0 ? 'b' : 'w';
  const recompensaMonedas = Math.min(250, 20 + n * 10);

  return { botDifficulty, tiempoSegundos, colorJugador, recompensaMonedas };
}

function nivelInicialPorElo(elo = 1000) {
  if (elo < 1050) return 1;
  if (elo < 1200) return 2;
  if (elo < 1350) return 4;
  if (elo < 1500) return 6;
  return 8;
}

app.post('/api/retos/generar', async (req, res) => {
  try {
    const userId = extraerTokenBearer(req);
    if (!esObjectIdValido(userId)) {
      return res.status(401).json({ exito: false, mensaje: 'Inicia sesión para jugar Retos IA.' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });
    }

    if (!user.retoIA) {
      user.retoIA = {
        nivel: nivelInicialPorElo(user.elo ?? 1000),
        racha: 0,
        completados: 0,
        retoActual: {},
      };
    }

    // Si es la primera vez (0 completados y sin reto previo), ajustar nivel inicial al Elo
    if ((user.retoIA.completados || 0) === 0 && !user.retoIA.retoActual?.id) {
      user.retoIA.nivel = nivelInicialPorElo(user.elo ?? 1000);
    }

    const nivel = user.retoIA.nivel || 1;
    const { botDifficulty, tiempoSegundos, colorJugador, recompensaMonedas } =
      calcularParametrosReto(nivel);

    // Respaldo local por defecto
    const idxRespaldo = (nivel - 1) % RETOS_RESPALDO.length;
    let titulo = `${RETOS_RESPALDO[idxRespaldo].titulo} (Nv. ${nivel})`;
    let descripcion = `${RETOS_RESPALDO[idxRespaldo].descripcion} Juegas con ${
      colorJugador === 'w' ? 'Blancas' : 'Negras'
    } vs bot ${botDifficulty}.`;
    let origen = 'local';

    const apiKey = process.env.GEMINI_API_KEY;
    if (apiKey) {
      try {
        const prompt = `Genera un reto de ajedrez en español para Krono Chess.
Datos del jugador:
- Elo: ${user.elo ?? 1000}
- Nivel de reto actual: ${nivel}
- Racha de victorias: ${user.retoIA.racha || 0}
- Dificultad del bot asignada: ${botDifficulty}
- Color del jugador: ${colorJugador === 'w' ? 'Blancas' : 'Negras'}
- Tiempo: ${Math.round(tiempoSegundos / 60)} minutos

Responde ÚNICAMENTE con un objeto JSON válido con este formato exacto:
{"titulo": "máximo 5 palabras", "descripcion": "máximo 22 palabras motivando el reto"}`;

        const aiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0.7,
                maxOutputTokens: 120,
              },
            }),
          }
        );

        if (aiRes.ok) {
          const aiData = await aiRes.json();
          const rawText = aiData?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          const limpio = rawText.replace(/```json|```/gi, '').trim();
          const parsed = JSON.parse(limpio);
          if (parsed?.titulo && parsed?.descripcion) {
            titulo = String(parsed.titulo).trim().slice(0, 60);
            descripcion = String(parsed.descripcion).trim().slice(0, 180);
            origen = 'gemini';
          }
        }
      } catch (aiErr) {
        console.warn('Usando reto de respaldo local:', aiErr.message);
      }
    }

    const nuevoReto = {
      id: `RETO_${Date.now()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      titulo,
      descripcion,
      botDifficulty,
      tiempoSegundos,
      recompensaMonedas,
      colorJugador,
      completado: false,
    };

    user.retoIA.retoActual = nuevoReto;
    user.markModified('retoIA');
    await user.save();

    return res.status(200).json({
      exito: true,
      origen,
      nivel: user.retoIA.nivel,
      racha: user.retoIA.racha || 0,
      completados: user.retoIA.completados || 0,
      reto: nuevoReto,
      usuario: formatearUsuarioAppTsx(user),
    });
  } catch (err) {
    console.error('Error en /api/retos/generar:', err);
    return res.status(500).json({ exito: false, mensaje: 'Error interno al generar el reto.' });
  }
});

app.post('/api/retos/completar', async (req, res) => {
  try {
    const userId = extraerTokenBearer(req);
    if (!esObjectIdValido(userId)) {
      return res.status(401).json({ exito: false, mensaje: 'Sesión inválida.' });
    }

    const { retoId, gano } = req.body || {};
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });
    }

    const actual = user.retoIA?.retoActual;
    if (!actual || !actual.id || (retoId && actual.id !== String(retoId))) {
      return res.status(400).json({ exito: false, mensaje: 'El reto no coincide o no existe.' });
    }

    if (actual.completado) {
      return res.status(200).json({
        exito: true,
        alreadyClaimed: true,
        coinsEarned: 0,
        nivel: user.retoIA.nivel,
        racha: user.retoIA.racha,
        usuario: formatearUsuarioAppTsx(user),
      });
    }

    if (!gano) {
      user.retoIA.racha = 0;
      user.markModified('retoIA');
      await user.save();
      return res.status(200).json({
        exito: true,
        ganado: false,
        coinsEarned: 0,
        nivel: user.retoIA.nivel,
        racha: 0,
        mensaje: '¡Buen intento! Tu racha se reinició, inténtalo de nuevo.',
        usuario: formatearUsuarioAppTsx(user),
      });
    }

    const coinsEarned = Number(actual.recompensaMonedas || 30);
    user.monedas = (user.monedas ?? 200) + coinsEarned;
    user.retoIA.retoActual.completado = true;
    user.retoIA.nivel = (user.retoIA.nivel || 1) + 1;
    user.retoIA.racha = (user.retoIA.racha || 0) + 1;
    user.retoIA.completados = (user.retoIA.completados || 0) + 1;
    user.markModified('retoIA');
    await user.save();

    return res.status(200).json({
      exito: true,
      ganado: true,
      coinsEarned,
      nuevoNivel: user.retoIA.nivel,
      racha: user.retoIA.racha,
      completados: user.retoIA.completados,
      mensaje: `¡Reto superado! Ganaste +${coinsEarned} monedas. Siguiente reto: Nivel ${user.retoIA.nivel}.`,
      usuario: formatearUsuarioAppTsx(user),
    });
  } catch (err) {
    console.error('Error en /api/retos/completar:', err);
    return res.status(500).json({ exito: false, mensaje: 'Error interno al completar el reto.' });
  }
});
// ==========================================
// COACH IA RENTABLE (CACHÉ + LÍMITE DIARIO + MONEDAS)
// ==========================================
const COACH_COSTO_MONEDAS = 25;
const COACH_GRATIS_FREE_DIA = 1;
const COACH_GRATIS_PRO_DIA = 10;
const COACH_COOLDOWN_MS = 10 * 1000;

const coachCache = new Map();       // clave: "fen|pregunta" -> { respuesta, ts }
const coachCooldowns = new Map();   // clave: userId -> ultimoTimestamp

app.post('/api/coach/analizar', async (req, res) => {
  try {
    const userId = extraerTokenBearer(req);
    if (!esObjectIdValido(userId)) {
      return res.status(401).json({
        exito: false,
        mensaje: 'Inicia sesión para usar el Coach IA.',
      });
    }

    const { fen, pregunta = '¿Cuál es mi mejor jugada?', historial = [], colorJugador = 'w' } = req.body || {};
    if (!fen || typeof fen !== 'string') {
      return res.status(400).json({ exito: false, mensaje: 'Posición FEN inválida.' });
    }

    const preguntaLimpia = String(pregunta).trim().slice(0, 120) || '¿Cuál es mi mejor jugada?';

    // Anti-spam: cooldown de 10s por usuario
    const ahora = Date.now();
    const ultimoUso = coachCooldowns.get(userId) || 0;
    if (ahora - ultimoUso < COACH_COOLDOWN_MS) {
      const segs = Math.ceil((COACH_COOLDOWN_MS - (ahora - ultimoUso)) / 1000);
      return res.status(429).json({
        exito: false,
        mensaje: `Espera ${segs}s antes de hacer otra pregunta al Coach.`,
      });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ exito: false, mensaje: 'Usuario no encontrado.' });
    }

    const hoy = obtenerFechaHoyMexico();
    if (user.coachFechaUltimoUso !== hoy) {
      user.coachUsadosHoy = 0;
      user.coachFechaUltimoUso = hoy;
    }

    const esPro = Boolean(user.esPro);
    const limiteGratis = esPro ? COACH_GRATIS_PRO_DIA : COACH_GRATIS_FREE_DIA;
    const usadosHoy = user.coachUsadosHoy || 0;
    const usaGratis = usadosHoy < limiteGratis;
    const costo = usaGratis ? 0 : COACH_COSTO_MONEDAS;

    if (!usaGratis && (user.monedas ?? 200) < costo) {
      return res.status(400).json({
        exito: false,
        codigo: 'MONEDAS_INSUFICIENTES',
        mensaje: `Ya usaste tu consulta gratis de hoy. Necesitas ${costo} monedas (tienes ${user.monedas ?? 0}). Abre un Cofre de Anuncios para ganar monedas.`,
        coachUsadosHoy: usadosHoy,
        limiteGratis,
        costoMonedas: costo,
      });
    }

    // 1. Revisar caché por FEN + pregunta (ahorro del 100% en posiciones repetidas)
    const cacheKey = `${fen.trim()}|${preguntaLimpia.toLowerCase()}`;
    let respuestaTexto = coachCache.get(cacheKey)?.respuesta || null;
    let origen = 'cache';

    if (!respuestaTexto) {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          exito: false,
          mensaje: 'El Coach IA aún no tiene configurada GEMINI_API_KEY en el servidor.',
        });
      }

      const ultimasJugadas = Array.isArray(historial) ? historial.slice(-6).join(' ') : '';
      const ladoTexto = colorJugador === 'b' ? 'Negras' : 'Blancas';

     const prompt = `Eres un Coach de ajedrez de élite en Krono Chess.
Posición actual (FEN): ${fen}
El jugador lleva: ${ladoTexto}
Últimas jugadas: ${ultimasJugadas || 'Inicio de partida'}
Pregunta del jugador: "${preguntaLimpia}"

Reglas estrictas de respuesta:
- PROHIBIDO usar notación algebraica en inglés o abreviaturas (NO escribas Ba6, Nf3, Qd6, exd4). Escribe siempre la jugada en palabras en español (ejemplo: "mueve tu Alfil a a6", "mueve tu Caballo a f3", "captura con tu peón en d4").
- Responde en español en MÁXIMO 2 o 3 líneas cortas y directas.
- Indica una jugada concreta o idea clara y el porqué en lenguaje sencillo.
- Prohibido usar saludos, rodeos o párrafos largos.
- NO uses Markdown ni asteriscos (**). Escribe en texto plano.
- Usa nombres de piezas en español (por ejemplo: Dama a d6, Caballo a f3) en lugar de solo notación en inglés.
- Habla directamente al jugador en segunda persona ("tú"). No menciones "Krono Chess" en las felicitaciones.`;

      const aiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.4,
              maxOutputTokens: 160,
            },
          }),
        }
      );

      if (!aiRes.ok) {
        return res.status(502).json({
          exito: false,
          mensaje: 'El Coach IA está ocupado en este momento. Intenta en unos segundos.',
        });
      }

      const aiData = await aiRes.json();
      respuestaTexto =
        aiData?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ||
        'No pude analizar esta posición en este momento.';
      origen = 'gemini';

      // Guardar en caché (máximo 1500 posiciones en RAM)
      coachCache.set(cacheKey, { respuesta: respuestaTexto, ts: ahora });
      if (coachCache.size > 1500) {
        const firstKey = coachCache.keys().next().value;
        coachCache.delete(firstKey);
      }
    }

    // 2. Descontar cuota gratis o monedas
    user.coachUsadosHoy = usadosHoy + 1;
    if (costo > 0) {
      user.monedas = Math.max(0, (user.monedas ?? 200) - costo);
    }
    await user.save();
    coachCooldowns.set(userId, ahora);

    return res.status(200).json({
      exito: true,
      origen,
      respuesta: respuestaTexto,
      costoCobrado: costo,
      coachUsadosHoy: user.coachUsadosHoy,
      limiteGratis,
      gratisRestantes: Math.max(0, limiteGratis - user.coachUsadosHoy),
      usuario: formatearUsuarioAppTsx(user),
    });
  } catch (err) {
    console.error('Error en /api/coach/analizar:', err);
    return res.status(500).json({
      exito: false,
      mensaje: 'Error interno al consultar el Coach IA.',
    });
  }
});
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Servidor corriendo en el puerto ${PORT}`);
});
