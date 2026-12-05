require('dotenv').config(); // <-- Debe ser la línea 1
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const mongoose = require('mongoose');
const { Chess } = require('chess.js');
const User = require('./src/models/User');
const PartidaActiva = require('./src/models/PartidaActiva');

const app = express();require('dotenv').config(); // <-- Debe ser la línea 1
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
  dbName: 'ajedrez_db'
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
    baseDeDatos: mongoose.connection.name
  });
});

// ==========================================
// HELPERS Y CATÁLOGOS DE TIENDA / MONEDAS
// ==========================================
const esEmailValido = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const esObjectIdValido = (id) => Boolean(id && mongoose.Types.ObjectId.isValid(String(id)));
const escaparRegex = (texto = '') => String(texto).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const regexExactoInsensible = (texto = '') => new RegExp(`^${escaparRegex(String(texto).trim())}$`, 'i');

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

if (!global.usuariosConectados) {
  global.usuariosConectados = {};
}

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

async function finalizarPartidaYActualizarElo(salaId, io, colorGanador) {
  const sala = salas[salaId];
  if (!sala || sala.gameOver) return;

  sala.gameOver = true;
  if (sala.intervalId) {
    clearInterval(sala.intervalId);
    sala.intervalId = null;
  }

  try {
    const jugadorBlanco = sala.jugadores.find(j => j.color === 'w');
    const jugadorNegro = sala.jugadores.find(j => j.color === 'b');

    if (jugadorBlanco && jugadorNegro && jugadorBlanco.userId && jugadorNegro.userId) {
      const userW = await User.findById(jugadorBlanco.userId);
      const userB = await User.findById(jugadorNegro.userId);

      if (userW && userB) {
        let resultadoW = 0.5;
        if (colorGanador === 'w') resultadoW = 1;
        else if (colorGanador === 'b') resultadoW = 0;

        const calculo = calcularNuevoElo(userW.elo, userB.elo, resultadoW);
        const movimientosPartida = sala.historialMovimientos || [];

        const historialW = {
          id: salaId,
          fecha: new Date(),
          oponente: userB.usuario,
          resultado: colorGanador === 'w' ? '1-0' : (colorGanador === 'b' ? '0-1' : '1/2-1/2'),
          precision: Math.floor(Math.random() * 15) + 82,
          movimientos: movimientosPartida
        };
        userW.historialPartidas.push(historialW);

        userW.elo = calculo.nuevoEloA;
        userW.partidasJugadas += 1;
        if (colorGanador === 'w') {
          userW.partidasGanadas += 1;
          userW.retoCumplidoHoy = true;
        } else if (colorGanador === 'b') {
          userW.partidasPerdidas += 1;
        } else {
          userW.partidasEmpatadas += 1;
        }
        await userW.save();

        const historialB = {
          id: salaId,
          fecha: new Date(),
          oponente: userW.usuario,
          resultado: colorGanador === 'b' ? '1-0' : (colorGanador === 'w' ? '0-1' : '1/2-1/2'),
          precision: Math.floor(Math.random() * 15) + 82,
          movimientos: movimientosPartida
        };
        userB.historialPartidas.push(historialB);

        userB.elo = calculo.nuevoEloB;
        userB.partidasJugadas += 1;
        if (colorGanador === 'b') {
          userB.partidasGanadas += 1;
          userB.retoCumplidoHoy = true;
        } else if (colorGanador === 'w') {
          userB.partidasPerdidas += 1;
        } else {
          userB.partidasEmpatadas += 1;
        }
        await userB.save();

        io.to(jugadorBlanco.id).emit('actualizacion_elo', {
          nuevoElo: userW.elo,
          cambioElo: calculo.cambioA,
          ganadas: userW.partidasGanadas,
          perdidas: userW.partidasPerdidas,
          empatadas: userW.partidasEmpatadas,
          historialPartidas: userW.historialPartidas
        });

        io.to(jugadorNegro.id).emit('actualizacion_elo', {
          nuevoElo: userB.elo,
          cambioElo: calculo.cambioB,
          ganadas: userB.partidasGanadas,
          perdidas: userB.partidasPerdidas,
          empatadas: userB.partidasEmpatadas,
          historialPartidas: userB.historialPartidas
        });
      }
    }
  } catch (err) {
    console.error("Error al actualizar Elo y guardar historial en base de datos:", err);
  }
}

async function procesarAbandonoYActualizarElo(salaId, io, socketIdQueAbandona) {
  const sala = salas[salaId];
  if (!sala || sala.gameOver) return;

  sala.gameOver = true;
  if (sala.intervalId) {
    clearInterval(sala.intervalId);
    sala.intervalId = null;
  }

  try {
    const jugadorQueAbandona = sala.jugadores.find(j => j.id === socketIdQueAbandona);
    const jugadorQueSeQueda = sala.jugadores.find(j => j.id !== socketIdQueAbandona);

    if (jugadorQueAbandona && jugadorQueSeQueda && jugadorQueAbandona.userId && jugadorQueSeQueda.userId) {
      const userW = await User.findById(sala.jugadores.find(j => j.color === 'w')?.userId);
      const userB = await User.findById(sala.jugadores.find(j => j.color === 'b')?.userId);

      if (userW && userB) {
        const colorGanador = jugadorQueSeQueda.color;
        let resultadoW = (colorGanador === 'w') ? 1 : 0;

        const calculo = calcularNuevoElo(userW.elo, userB.elo, resultadoW);
        const movimientosPartida = sala.historialMovimientos || [];

        const historialW = {
          id: salaId,
          fecha: new Date(),
          oponente: userB.usuario,
          resultado: colorGanador === 'w' ? '1-0' : '0-1',
          precision: 80,
          movimientos: movimientosPartida
        };
        userW.historialPartidas.push(historialW);

        userW.elo = calculo.nuevoEloA;
        userW.partidasJugadas += 1;
        if (colorGanador === 'w') {
          userW.partidasGanadas += 1;
          userW.retoCumplidoHoy = true;
        } else {
          userW.partidasPerdidas += 1;
        }
        await userW.save();

        const historialB = {
          id: salaId,
          fecha: new Date(),
          oponente: userW.usuario,
          resultado: colorGanador === 'b' ? '1-0' : '0-1',
          precision: 80,
          movimientos: movimientosPartida
        };
        userB.historialPartidas.push(historialB);

        userB.elo = calculo.nuevoEloB;
        userB.partidasJugadas += 1;
        if (colorGanador === 'b') {
          userB.partidasGanadas += 1;
          userB.retoCumplidoHoy = true;
        } else {
          userB.partidasPerdidas += 1;
        }
        await userB.save();

        const socketBlancoId = sala.jugadores.find(j => j.color === 'w')?.id;
        const socketNegroId = sala.jugadores.find(j => j.color === 'b')?.id;

        if (socketBlancoId) {
          io.to(socketBlancoId).emit('actualizacion_elo', {
            nuevoElo: userW.elo,
            cambioElo: calculo.cambioA,
            ganadas: userW.partidasGanadas,
            perdidas: userW.partidasPerdidas,
            empatadas: userW.partidasEmpatadas,
            historialPartidas: userW.historialPartidas
          });
        }

        if (socketNegroId) {
          io.to(socketNegroId).emit('actualizacion_elo', {
            nuevoElo: userB.elo,
            cambioElo: calculo.cambioB,
            ganadas: userB.partidasGanadas,
            perdidas: userB.partidasPerdidas,
            empatadas: userB.partidasEmpatadas,
            historialPartidas: userB.historialPartidas
          });
        }
      }
    }
    await PartidaActiva.deleteOne({ salaId });
  } catch (err) {
    console.error("Error al procesar abandono de Elo:", err);
  }
}

function iniciarTemporizadorSala(salaId, io) {
  try {
    if (!salas[salaId] || salas[salaId].intervalId) return;
    if (salas[salaId].tiempoBlancas === 0) return;

    salas[salaId].intervalId = setInterval(async () => {
      const sala = salas[salaId];
      if (!sala || !sala.partidaIniciada || sala.gameOver) return;

      const turnoActual = sala.game.turn();

      if (turnoActual === 'w') {
        sala.tiempoBlancas -= 1;
        if (sala.tiempoBlancas <= 0) {
          sala.tiempoBlancas = 0;
          sala.gameOver = true;
          if (sala.intervalId) {
            clearInterval(sala.intervalId);
            sala.intervalId = null;
          }
          io.to(salaId).emit('tiempo_agotado', { colorPerdedor: 'w', mensaje: '¡Tiempo agotado! Ganan las Negras por tiempo ⏱️' });
          await finalizarPartidaYActualizarElo(salaId, io, 'b');
          await PartidaActiva.deleteOne({ salaId });
        }
      } else {
        sala.tiempoNegras -= 1;
        if (sala.tiempoNegras <= 0) {
          sala.tiempoNegras = 0;
          sala.gameOver = true;
          if (sala.intervalId) {
            clearInterval(sala.intervalId);
            sala.intervalId = null;
          }
          io.to(salaId).emit('tiempo_agotado', { colorPerdedor: 'b', mensaje: '¡Tiempo agotado! Ganan las Blancas por tiempo ⏱️' });
          await finalizarPartidaYActualizarElo(salaId, io, 'w');
          await PartidaActiva.deleteOne({ salaId });
        }
      }

      io.to(salaId).emit('actualizar_tiempo', {
        tiempoBlancas: sala.tiempoBlancas,
        tiempoNegras: sala.tiempoNegras
      });
    }, 1000);
  } catch (err) {
    console.error("Error en temporizador de sala:", err);
  }
}

function dispararInvitacionAmigo(socket, { usuarioOrigen, usuarioDestino, tiempo, incremento }) {
  if (!usuarioDestino) {
    socket.emit('notificacion', 'Nombre de usuario destino inválido.');
    return;
  }

  const destinoClean = String(usuarioDestino).trim();
  const salaIdNueva = `RETO_${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
  const tiempoPartida = tiempo !== undefined ? Number(tiempo) : 300;
  const incrementoPartida = incremento !== undefined ? Number(incremento) : 2;

  salas[salaIdNueva] = {
    jugadores: [],
    game: new Chess(),
    partidaIniciada: false,
    tiempoBlancas: tiempoPartida,
    tiempoNegras: tiempoPartida,
    tiempoBlancasOriginal: tiempoPartida,
    incremento: incrementoPartida,
    historialMovimientos: [],
    intervalId: null,
    gameOver: false
  };

  io.to(destinoClean).emit('recibir_reto_amigo', {
    retador: usuarioOrigen,
    sala: salaIdNueva,
    tiempo: tiempoPartida,
    socketIdRetador: socket.id
  });

  socket.emit('notificacion', `¡Invitación enviada con éxito a @${usuarioDestino}!`);
}

io.on('connection', (socket) => {
  console.log(`Usuario conectado: ${socket.id}`);

  socket.on('registrar_usuario_socket', (nombreUsuario) => {
    try {
      if (nombreUsuario && typeof nombreUsuario === 'string') {
        const usernameClean = nombreUsuario.trim();
        socket.join(usernameClean);
        socket.join(usernameClean.toLowerCase());

        global.usuariosConectados[usernameClean] = socket.id;
        global.usuariosConectados[usernameClean.toLowerCase()] = socket.id;
      }
    } catch (err) {
      console.error("Error al registrar socket:", err);
    }
  });

  socket.on('reconectar_partida', async ({ userId, usuario }) => {
    try {
      for (const salaId in salas) {
        const sala = salas[salaId];
        const jugadorIndex = sala.jugadores.findIndex(j => j.userId && String(j.userId) === String(userId));

        if (jugadorIndex !== -1 && !sala.gameOver) {
          const viejoSocketId = sala.jugadores[jugadorIndex].id;
          if (global.temporizadoresDesconexion[viejoSocketId]) {
            clearTimeout(global.temporizadoresDesconexion[viejoSocketId]);
            delete global.temporizadoresDesconexion[viejoSocketId];
          }

          sala.jugadores[jugadorIndex].id = socket.id;
          socket.join(salaId);

          if (usuario) {
            global.usuariosConectados[usuario] = socket.id;
            global.usuariosConectados[usuario.toLowerCase()] = socket.id;
          }

          socket.emit('sala_unida', {
            sala: salaId,
            esAnfitrion: sala.jugadores[jugadorIndex].color === 'w',
            color: sala.jugadores[jugadorIndex].color,
            juegoIniciado: true,
            fen: sala.game.fen(),
            partidaIniciada: true,
            tiempoBlancas: sala.tiempoBlancas,
            tiempoNegras: sala.tiempoNegras,
            jugadores: sala.jugadores
          });

          io.to(salaId).emit('notificacion', `✅ ¡${usuario || 'El jugador'} se ha reconectado a la partida!`);
          return;
        }
      }
    } catch (err) {
      console.error("Error al reconectar partida:", err);
    }
  });

  socket.on('salir_sala', async ({ sala, partidaIniciada }) => {
    try {
      if (sala && salas[sala]) {
        const salaObj = salas[sala];
        if (partidaIniciada && !salaObj.gameOver) {
          await procesarAbandonoYActualizarElo(sala, io, socket.id);
        } else {
          socket.to(sala).emit('jugador_desconectado', { mensaje: 'El oponente ha abandonado la sala.' });
        }
        destruirSala(sala);
        await PartidaActiva.deleteOne({ salaId: sala });
        socket.leave(sala);
      }
    } catch (err) {
      console.error("Error al salir de la sala:", err);
    }
  });

  socket.on('invitar_amigo_inteligente', (data) => {
    try {
      dispararInvitacionAmigo(socket, data || {});
    } catch (err) {
      console.error("Error en invitación inteligente:", err);
    }
  });

  socket.on('enviar_reto_amigo', (data) => {
    try {
      dispararInvitacionAmigo(socket, data || {});
    } catch (err) {
      console.error("Error en envío de reto:", err);
    }
  });

  socket.on('aceptar_reto_amigo', async ({ retador, sala: salaId, socketIdRetador, tiempo, incremento }) => {
    try {
      if (!salaId || !socketIdRetador) {
        socket.emit('notificacion', 'Datos de sala o retador inválidos.');
        return;
      }

      const usernameInvitado = Object.keys(global.usuariosConectados).find(k => global.usuariosConectados[k] === socket.id);
      const userInvitado = usernameInvitado ? await User.findOne({ usuario: { $regex: regexExactoInsensible(usernameInvitado) } }) : null;

      const socketRetador = io.sockets.sockets.get(socketIdRetador);
      const usernameRetador = socketRetador
        ? Object.keys(global.usuariosConectados).find(k => global.usuariosConectados[k] === socketIdRetador)
        : retador;
      const userRetador = usernameRetador ? await User.findOne({ usuario: { $regex: regexExactoInsensible(usernameRetador) } }) : null;

      const tiempoSeleccionado = tiempo !== undefined ? Number(tiempo) : (salas[salaId]?.tiempoBlancas || 300);
      const incrementoPartida = incremento !== undefined ? Number(incremento) : (salas[salaId]?.incremento ?? 2);

      if (!salas[salaId]) {
        salas[salaId] = {
          jugadores: [],
          game: new Chess(),
          tiempoBlancas: tiempoSeleccionado,
          tiempoNegras: tiempoSeleccionado,
          tiempoBlancasOriginal: tiempoSeleccionado,
          incremento: incrementoPartida,
          historialMovimientos: [],
          partidaIniciada: false,
          intervalId: null,
          gameOver: false
        };
      }

      const jugadorBlanco = {
        id: socketIdRetador,
        userId: userRetador ? userRetador._id : null,
        color: 'w',
        usuario: userRetador ? userRetador.usuario : (retador || 'Blancas'),
        elo: userRetador?.elo || 1200,
        avatar: userRetador?.avatar || '',
        cosmeticosEquipados: userRetador?.cosmeticosEquipados || {}
      };

      const jugadorNegro = {
        id: socket.id,
        userId: userInvitado ? userInvitado._id : null,
        color: 'b',
        usuario: userInvitado ? userInvitado.usuario : 'Negras',
        elo: userInvitado?.elo || 1200,
        avatar: userInvitado?.avatar || '',
        cosmeticosEquipados: userInvitado?.cosmeticosEquipados || {}
      };

      salas[salaId].jugadores = [jugadorBlanco, jugadorNegro];
      salas[salaId].tiempoBlancas = tiempoSeleccionado;
      salas[salaId].tiempoNegras = tiempoSeleccionado;
      salas[salaId].tiempoBlancasOriginal = tiempoSeleccionado;
      salas[salaId].incremento = incrementoPartida;
      salas[salaId].partidaIniciada = true;

      if (socketRetador) socketRetador.join(salaId);
      socket.join(salaId);

      io.to(socketIdRetador).emit('sala_unida', {
        sala: salaId,
        esAnfitrion: true,
        color: 'w',
        juegoIniciado: true,
        fen: salas[salaId].game.fen(),
        partidaIniciada: true,
        tiempoBlancas: tiempoSeleccionado,
        tiempoNegras: tiempoSeleccionado,
        jugadores: salas[salaId].jugadores,
        cosmeticosEquipados: jugadorBlanco.cosmeticosEquipados
      });

      socket.emit('sala_unida', {
        sala: salaId,
        esAnfitrion: false,
        color: 'b',
        juegoIniciado: true,
        fen: salas[salaId].game.fen(),
        partidaIniciada: true,
        tiempoBlancas: tiempoSeleccionado,
        tiempoNegras: tiempoSeleccionado,
        jugadores: salas[salaId].jugadores,
        cosmeticosEquipados: jugadorNegro.cosmeticosEquipados
      });

      io.to(salaId).emit('iniciar_partida', {
        sala: salaId,
        tiempoBlancas: tiempoSeleccionado,
        tiempoNegras: tiempoSeleccionado,
        fen: salas[salaId].game.fen(),
        jugadores: salas[salaId].jugadores,
        mensaje: `¡Partida aceptada! Comienza el duelo.`
      });

      iniciarTemporizadorSala(salaId, io);
    } catch (err) {
      console.error("Error al aceptar reto:", err);
      socket.emit('notificacion', 'Error al iniciar la partida por reto.');
    }
  });

  socket.on('rechazar_reto_amigo', ({ socketIdRetador }) => {
    try {
      if (socketIdRetador) {
        io.to(socketIdRetador).emit('notificacion', 'Tu amigo rechazó el reto.');
      }
    } catch (err) {
      console.error("Error al rechazar reto:", err);
    }
  });

  socket.on('enviar_mensaje_privado', ({ socketIdDestino, remitente, mensaje }) => {
    try {
      if (socketIdDestino && mensaje) {
        io.to(socketIdDestino).emit('recibir_mensaje_privado', {
          remitente,
          texto: String(mensaje).trim(),
          hora: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        });
      }
    } catch (err) {
      console.error("Error en mensaje privado:", err);
    }
  });

  socket.on('obtener_reto_diario', async ({ userId }) => {
    try {
      if (!esObjectIdValido(userId)) return;
      const user = await User.findById(userId);
      if (!user) return;

      const diaActual = user.diaRetoActual || 1;
      const retoGenerado = generarRetoAutomatico(diaActual);

      const hoy = new Date().toDateString();
      const ultimaFecha = user.ultimaFechaRetoCompletado ? new Date(user.ultimaFechaRetoCompletado).toDateString() : null;
      const yaCompletadoHoy = (ultimaFecha === hoy);

      socket.emit('actualizacion_reto_diario', {
        reto: retoGenerado,
        dia: diaActual,
        completadoHoy: yaCompletadoHoy
      });
    } catch (err) {
      console.error("Error al obtener reto diario:", err);
    }
  });

  socket.on('completar_reto_diario', async ({ userId }) => {
    try {
      if (!esObjectIdValido(userId)) return;
      const user = await User.findById(userId);
      if (!user) return;

      const hoy = new Date().toDateString();
      const ultimaFecha = user.ultimaFechaRetoCompletado ? new Date(user.ultimaFechaRetoCompletado).toDateString() : null;

      if (ultimaFecha === hoy) {
        socket.emit('notificacion', 'Ya reclamaste tu recompensa de hoy. ¡Vuelve mañana!');
        return;
      }

      if (!user.retoCumplidoHoy) {
        socket.emit('notificacion', 'Tienes que cumplir con el reto para poder cobrar la recompensa.');
        return;
      }

      const diaActual = user.diaRetoActual || 1;
      const retoGenerado = generarRetoAutomatico(diaActual);
      const recompensa = retoGenerado.recompensaElo;

      user.elo += recompensa;
      const recompensaMonedas = 150;
      user.monedas = (user.monedas || 0) + recompensaMonedas;
      user.diaRetoActual = diaActual + 1;
      user.ultimaFechaRetoCompletado = new Date();
      user.retoCumplidoHoy = false;
      await user.save();

      socket.emit('reto_completado_exito', {
        nuevoElo: user.elo,
        nuevasMonedas: user.monedas,
        mensaje: `¡Reto superado! Ganaste +${recompensa} puntos Elo 🏆`
      });
    } catch (err) {
      console.error("Error al completar reto diario:", err);
    }
  });

  if (!global.colaEspera) {
    global.colaEspera = [];
  }

  socket.on('buscar_partida_elo', async (data) => {
    try {
      const { userId, usuario, elo, avatar, tiempo, incremento } = data || {};
      const tiempoSeleccionado = tiempo !== undefined ? Number(tiempo) : 300;
      const incrementoSeleccionado = incremento !== undefined ? Number(incremento) : 2;

      const docUsuarioActual = esObjectIdValido(userId) ? await User.findById(userId).lean() : null;
      const cosmeticosActual = docUsuarioActual?.cosmeticosEquipados || {};

      global.colaEspera = global.colaEspera.filter(item => item.socketId !== socket.id);

      const oponenteIndex = global.colaEspera.findIndex(item => {
        const mismoUsuario = (item.userId && userId && String(item.userId) === String(userId)) ||
          (item.usuario && usuario && item.usuario.toLowerCase() === usuario.toLowerCase());
        const rangoValido = Math.abs(item.elo - (elo || 1200)) <= 300;
        return rangoValido && !mismoUsuario;
      });

      if (oponenteIndex !== -1) {
        const oponente = global.colaEspera.splice(oponenteIndex, 1)[0];
        const salaId = `ELO_${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
        const tiempoFinalPartida = oponente.tiempo !== undefined ? Number(oponente.tiempo) : tiempoSeleccionado;
        const incrementoFinalPartida = oponente.incremento !== undefined ? Number(oponente.incremento) : incrementoSeleccionado;

        const docOponente = esObjectIdValido(oponente.userId) ? await User.findById(oponente.userId).lean() : null;

        const jugadorBlancoInfo = {
          id: oponente.socketId,
          userId: oponente.userId,
          usuario: oponente.usuario || 'Jugador 1',
          elo: oponente.elo || 1200,
          avatar: oponente.avatar || docOponente?.avatar || '',
          cosmeticosEquipados: docOponente?.cosmeticosEquipados || oponente.cosmeticosEquipados || {},
          color: 'w'
        };

        const jugadorNegroInfo = {
          id: socket.id,
          userId: userId,
          usuario: usuario || 'Jugador 2',
          elo: elo || 1200,
          avatar: avatar || docUsuarioActual?.avatar || '',
          cosmeticosEquipados: cosmeticosActual,
          color: 'b'
        };

        salas[salaId] = {
          jugadores: [jugadorBlancoInfo, jugadorNegroInfo],
          tiempoBlancas: tiempoFinalPartida,
          tiempoNegras: tiempoFinalPartida,
          tiempoBlancasOriginal: tiempoFinalPartida,
          incremento: incrementoFinalPartida,
          historialMovimientos: [],
          partidaIniciada: true,
          intervalId: null,
          gameOver: false,
          game: new Chess()
        };

        const socketOponente = io.sockets.sockets.get(oponente.socketId);
        if (socketOponente) socketOponente.join(salaId);
        socket.join(salaId);

        io.to(oponente.socketId).emit('sala_unida', {
          sala: salaId,
          esAnfitrion: true,
          color: 'w',
          juegoIniciado: true,
          fen: salas[salaId].game.fen(),
          partidaIniciada: true,
          tiempoBlancas: tiempoFinalPartida,
          tiempoNegras: tiempoFinalPartida,
          jugadores: salas[salaId].jugadores
        });

        socket.emit('sala_unida', {
          sala: salaId,
          esAnfitrion: false,
          color: 'b',
          juegoIniciado: true,
          fen: salas[salaId].game.fen(),
          partidaIniciada: true,
          tiempoBlancas: tiempoFinalPartida,
          tiempoNegras: tiempoFinalPartida,
          jugadores: salas[salaId].jugadores
        });

        io.to(salaId).emit('iniciar_partida', {
          sala: salaId,
          tiempoBlancas: tiempoFinalPartida,
          tiempoNegras: tiempoFinalPartida,
          fen: salas[salaId].game.fen(),
          jugadores: salas[salaId].jugadores,
          mensaje: `¡Oponente encontrado! Comienza la partida.`
        });

        iniciarTemporizadorSala(salaId, io);
      } else {
        global.colaEspera = global.colaEspera.filter(item =>
          item.socketId !== socket.id &&
          !(userId && item.userId && String(item.userId) === String(userId))
        );

        global.colaEspera.push({
          socketId: socket.id,
          userId,
          usuario,
          elo: elo || 1200,
          avatar: avatar || docUsuarioActual?.avatar || '',
          cosmeticosEquipados: cosmeticosActual,
          tiempo: tiempoSeleccionado,
          incremento: incrementoSeleccionado
        });

        socket.emit('notificacion', 'Buscando oponente de nivel similar...');
      }
    } catch (err) {
      console.error("Error en búsqueda por Elo:", err);
      socket.emit('notificacion', 'Error interno al buscar rival.');
    }
  });

  socket.on('cancelar_busqueda_elo', () => {
    try {
      if (global.colaEspera) {
        global.colaEspera = global.colaEspera.filter(item => item.socketId !== socket.id);
        socket.emit('notificacion', 'Búsqueda de Elo cancelada.');
      }
    } catch (err) {
      console.error("Error al cancelar búsqueda Elo:", err);
    }
  });

  socket.on('unirse_sala', ({ sala, tiempo, incremento, userId, usuario }) => {
    try {
      const salaTrim = sala ? String(sala).trim().toUpperCase() : '';
      const tiempoPartida = tiempo !== undefined ? Number(tiempo) : 300;
      const incrementoPartida = incremento !== undefined ? Number(incremento) : 2;

      if (!salaTrim) {
        socket.emit('notificacion', 'Por favor ingresa un código de sala válido.');
        return;
      }

      if (!salas[salaTrim]) {
        salas[salaTrim] = {
          jugadores: [],
          game: new Chess(),
          partidaIniciada: false,
          tiempoBlancas: tiempoPartida,
          tiempoNegras: tiempoPartida,
          tiempoBlancasOriginal: tiempoPartida,
          incremento: incrementoPartida,
          historialMovimientos: [],
          intervalId: null,
          gameOver: false
        };
      }

      const salaActualObj = salas[salaTrim];
      const yaEstaEnSala = salaActualObj.jugadores.find(j => j.id === socket.id);
      if (yaEstaEnSala) return;

      if (salaActualObj.jugadores.length === 0) {
        socket.join(salaTrim);
        salaActualObj.jugadores.push({
          id: socket.id,
          userId: userId || null,
          color: 'w',
          usuario: usuario || 'Anfitrión'
        });

        socket.emit('sala_unida', {
          sala: salaTrim,
          esAnfitrion: true,
          color: 'w',
          juegoIniciado: false,
          fen: salaActualObj.game.fen(),
          partidaIniciada: false
        });
        return;
      }

      if (salaActualObj.jugadores.length === 1 && !salaActualObj.partidaIniciada) {
        const socketIdAnfitrion = salaActualObj.jugadores[0].id;
        if (socketIdAnfitrion === socket.id) return;

        io.to(socketIdAnfitrion).emit('solicitud_unirse_sala', {
          sala: salaTrim,
          solicitanteSocketId: socket.id,
          nombreSolicitante: usuario || 'Un jugador',
          tiempo: tiempoPartida
        });

        socket.emit('esperando_aprobacion', {
          sala: salaTrim,
          mensaje: 'Solicitud enviada al anfitrión. Esperando respuesta...'
        });
        return;
      }

      socket.emit('notificacion', '⚠️ La sala ya está ocupada o la partida ya comenzó.');
    } catch (err) {
      console.error("Error al unirse a sala:", err);
    }
  });

  socket.on('aceptar_solicitud_sala', async ({ sala, solicitanteSocketId }) => {
    try {
      const salaObj = salas[sala];
      if (!salaObj) return;

      const socketSolicitante = io.sockets.sockets.get(solicitanteSocketId);
      if (!socketSolicitante) {
        socket.emit('notificacion', 'El jugador que solicitó unirse se desconectó.');
        return;
      }

      const usernameSolicitante = Object.keys(global.usuariosConectados).find(k => global.usuariosConectados[k] === solicitanteSocketId);
      const userInvitado = usernameSolicitante ? await User.findOne({ usuario: { $regex: regexExactoInsensible(usernameSolicitante) } }) : null;

      socketSolicitante.join(sala);
      salaObj.jugadores.push({
        id: solicitanteSocketId,
        userId: userInvitado ? userInvitado._id : null,
        usuario: userInvitado?.usuario || usernameSolicitante || 'Jugador 2',
        elo: userInvitado?.elo || 1200,
        avatar: userInvitado?.avatar || '',
        cosmeticosEquipados: userInvitado?.cosmeticosEquipados || {},
        color: 'b'
      });

      salaObj.partidaIniciada = true;
      iniciarTemporizadorSala(sala, io);

      socketSolicitante.emit('sala_unida', {
        sala: sala,
        esAnfitrion: false,
        color: 'b',
        juegoIniciado: true,
        fen: salaObj.game.fen(),
        partidaIniciada: true,
        jugadores: salaObj.jugadores
      });

      io.to(sala).emit('iniciar_partida', {
        sala: sala,
        tiempoBlancas: salaObj.tiempoBlancas,
        tiempoNegras: salaObj.tiempoNegras,
        fen: salaObj.game.fen(),
        jugadores: salaObj.jugadores,
        mensaje: '¡Solicitud aceptada! Comienza la partida.'
      });
    } catch (err) {
      console.error("Error al aceptar solicitud:", err);
    }
  });

  socket.on('verificar_sala_existe', ({ sala }, callback) => {
    try {
      const salaTrim = sala ? String(sala).trim().toUpperCase() : '';
      const existe = Boolean(salas[salaTrim] && salas[salaTrim].jugadores.length > 0);
      if (typeof callback === 'function') {
        callback({ existe });
      }
    } catch (err) {
      console.error("Error al verificar sala:", err);
      if (typeof callback === 'function') {
        callback({ existe: false });
      }
    }
  });

  socket.on('rechazar_solicitud_sala', ({ solicitanteSocketId }) => {
    try {
      const socketSolicitante = io.sockets.sockets.get(solicitanteSocketId);
      if (socketSolicitante) {
        socketSolicitante.emit('partida_rechazada', {
          mensaje: 'El anfitrión ha rechazado tu solicitud para unirte a la sala.'
        });
      }
    } catch (err) {
      console.error("Error al rechazar solicitud:", err);
    }
  });

  socket.on('enviar_mensaje', ({ sala, mensaje, remitente, nombreUsuario }) => {
    try {
      if (sala && mensaje && String(mensaje).trim()) {
        socket.to(sala).emit('recibir_mensaje', {
          id: Date.now().toString(),
          texto: String(mensaje).trim(),
          remitente,
          nombreUsuario: nombreUsuario || (remitente === 'w' ? 'Blancas' : 'Negras'),
          hora: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        });
      }
    } catch (err) {
      console.error("Error al enviar mensaje:", err);
    }
  });

  socket.on('enviar_emote', ({ sala, emote }) => {
    try {
      if (sala && emote) {
        socket.to(sala).emit('recibir_emote', emote);
      }
    } catch (err) {
      console.error("Error al transmitir emote:", err);
    }
  });

  socket.on('jugada', async (data) => {
    try {
      if (data && data.sala && data.move) {
        const salaId = data.sala;
        const sala = salas[salaId];

        if (sala && !sala.gameOver) {
          const turnoAnterior = sala.game.turn();
          const moveResult = sala.game.move(data.move);
          if (!moveResult) return;

          let calidad = 'buena';
          let explicacionText = 'Jugada sólida de desarrollo y control posicional.';
          let precisionJugada = Math.floor(Math.random() * 8) + 90;

          if (moveResult.captured) {
            calidad = 'excelente';
            explicacionText = `Captura ventajosa de pieza (${moveResult.captured.toUpperCase()}), ganando material en el tablero.`;
            precisionJugada = Math.floor(Math.random() * 5) + 95;
          } else if (sala.game.inCheck()) {
            calidad = 'brillante';
            explicacionText = '¡Jugada de ataque con jaque directo! Obliga al oponente a responder a la defensiva.';
            precisionJugada = 99;
          } else if (Math.random() < 0.15) {
            calidad = 'inexactitud';
            explicacionText = 'Inexactitud táctica menor; existía una opción de mayor presión en el centro.';
            precisionJugada = Math.floor(Math.random() * 10) + 75;
          }

          const incremento = sala.incremento ?? 2;
          if (turnoAnterior === 'w') {
            sala.tiempoBlancas += incremento;
          } else {
            sala.tiempoNegras += incremento;
          }

          if (!sala.historialMovimientos) sala.historialMovimientos = [];
          sala.historialMovimientos.push({
            from: data.move.from,
            to: data.move.to,
            piece: data.move.piece || 'p',
            fen: sala.game.fen(),
            eval: 0.1,
            quality: calidad,
            precision: precisionJugada,
            explicacion: explicacionText,
            bestMove: ''
          });

          socket.to(salaId).emit('jugada', data.move);

          io.to(salaId).emit('actualizar_tiempo', {
            tiempoBlancas: sala.tiempoBlancas,
            tiempoNegras: sala.tiempoNegras
          });

          PartidaActiva.findOneAndUpdate(
            { salaId: salaId },
            {
              fen: sala.game.fen(),
              tiempoBlancas: sala.tiempoBlancas,
              tiempoNegras: sala.tiempoNegras,
              turno: sala.game.turn(),
              historialMovimientos: sala.historialMovimientos,
              partidaIniciada: sala.partidaIniciada,
              gameOver: sala.gameOver,
              actualizadaEn: new Date()
            },
            { upsert: true, new: true }
          ).catch(err => console.error("Error al persistir jugada en BD:", err));

          if (sala.game.isCheckmate()) {
            const colorGanador = sala.game.turn() === 'w' ? 'b' : 'w';
            io.to(salaId).emit('notificacion', `¡Jaque Mate! Ganan las piezas ${colorGanador === 'w' ? 'Blancas ⚪' : 'Negras ⚫'}`);
            await finalizarPartidaYActualizarElo(salaId, io, colorGanador);
            await PartidaActiva.deleteOne({ salaId: salaId });
          } else if (sala.game.isDraw() || sala.game.isStalemate()) {
            io.to(salaId).emit('notificacion', '¡Partida terminada en Tablas (Empate) 🤝!');
            await finalizarPartidaYActualizarElo(salaId, io, 'empate');
            await PartidaActiva.deleteOne({ salaId: salaId });
          }
        }
      }
    } catch (e) {
      console.log("Error al procesar jugada:", e);
    }
  });

  socket.on('ofrecer_tablas', ({ sala }) => {
    try {
      if (sala && salas[sala]) {
        socket.to(sala).emit('recibir_oferta_tablas', {
          mensaje: 'Tu oponente te ha ofrecido tablas (empate). ¿Deseas aceptar?'
        });
        socket.emit('notificacion', 'Oferta de tablas enviada.');
      }
    } catch (err) {
      console.error("Error al ofrecer tablas:", err);
    }
  });

  socket.on('responder_tablas', async ({ sala, aceptado }) => {
    try {
      if (sala && salas[sala]) {
        if (aceptado) {
          await finalizarPartidaYActualizarElo(sala, io, 'empate');
          await PartidaActiva.deleteOne({ salaId: sala });
        } else {
          socket.to(sala).emit('notificacion', 'El oponente rechazó la oferta de tablas.');
        }
      }
    } catch (err) {
      console.error("Error al responder tablas:", err);
    }
  });

  socket.on('rendirse', async ({ sala }) => {
    try {
      const salaObj = salas[sala];
      if (!salaObj || salaObj.gameOver) return;

      salaObj.gameOver = true;
      if (salaObj.intervalId) {
        clearInterval(salaObj.intervalId);
        salaObj.intervalId = null;
      }

      const jugadorQueAbandona = salaObj.jugadores.find(j => j.id === socket.id);
      const jugadorQueSeQueda = salaObj.jugadores.find(j => j.id !== socket.id);

      if (jugadorQueAbandona && jugadorQueSeQueda && jugadorQueAbandona.userId && jugadorQueSeQueda.userId) {
        const userW = await User.findById(salaObj.jugadores.find(j => j.color === 'w')?.userId);
        const userB = await User.findById(salaObj.jugadores.find(j => j.color === 'b')?.userId);

        if (userW && userB) {
          const colorGanador = jugadorQueSeQueda.color;
          let resultadoW = (colorGanador === 'w') ? 1 : 0;

          const calculo = calcularNuevoElo(userW.elo, userB.elo, resultadoW);
          const movimientosPartida = salaObj.historialMovimientos || [];

          userW.historialPartidas.push({
            id: sala,
            fecha: new Date(),
            oponente: userB.usuario,
            resultado: colorGanador === 'w' ? '1-0' : '0-1',
            precision: 80,
            movimientos: movimientosPartida
          });
          userW.elo = calculo.nuevoEloA;
          userW.partidasJugadas += 1;
          if (colorGanador === 'w') userW.partidasGanadas += 1; else userW.partidasPerdidas += 1;
          await userW.save();

          userB.historialPartidas.push({
            id: sala,
            fecha: new Date(),
            oponente: userW.usuario,
            resultado: colorGanador === 'b' ? '1-0' : '0-1',
            precision: 80,
            movimientos: movimientosPartida
          });
          userB.elo = calculo.nuevoEloB;
          userB.partidasJugadas += 1;
          if (colorGanador === 'b') userB.partidasGanadas += 1; else userB.partidasPerdidas += 1;
          await userB.save();

          const socketBlancoId = salaObj.jugadores.find(j => j.color === 'w')?.id;
          const socketNegroId = salaObj.jugadores.find(j => j.color === 'b')?.id;

          if (socketBlancoId) {
            io.to(socketBlancoId).emit('actualizacion_elo', {
              nuevoElo: userW.elo,
              cambioElo: calculo.cambioA,
              ganadas: userW.partidasGanadas,
              perdidas: userW.partidasPerdidas,
              empatadas: userW.partidasEmpatadas,
              historialPartidas: userW.historialPartidas
            });
          }

          if (socketNegroId) {
            io.to(socketNegroId).emit('actualizacion_elo', {
              nuevoElo: userB.elo,
              cambioElo: calculo.cambioB,
              ganadas: userB.partidasGanadas,
              perdidas: userB.partidasPerdidas,
              empatadas: userB.partidasEmpatadas,
              historialPartidas: userB.historialPartidas
            });
          }
        }
      }
      destruirSala(sala);
      await PartidaActiva.deleteOne({ salaId: sala });
    } catch (err) {
      console.error("Error al procesar rendición:", err);
    }
  });

  socket.on('solicitar_revancha', ({ sala }) => {
    try {
      if (sala && salas[sala]) {
        socket.to(sala).emit('oponente_quiere_revancha', {
          mensaje: '¡Tu oponente ha solicitado la revancha!'
        });
        socket.emit('notificacion', 'Solicitud de revancha enviada.');
      }
    } catch (err) {
      console.error("Error al solicitar revancha:", err);
    }
  });

  socket.on('aceptar_revancha', ({ sala }) => {
    try {
      if (sala && salas[sala]) {
        const salaObj = salas[sala];
        salaObj.game = new Chess();
        salaObj.gameOver = false;
        salaObj.historialMovimientos = [];

        if (salaObj.jugadores.length === 2) {
          const temp = salaObj.jugadores[0].color;
          salaObj.jugadores[0].color = salaObj.jugadores[1].color;
          salaObj.jugadores[1].color = temp;
        }

        const tiempoInicial = salaObj.tiempoBlancasOriginal || salaObj.tiempoBlancas || 300;
        salaObj.tiempoBlancas = tiempoInicial;
        salaObj.tiempoNegras = tiempoInicial;

        salaObj.jugadores.forEach(j => {
          io.to(j.id).emit('sala_unida', {
            sala: sala,
            esAnfitrion: j.color === 'w',
            color: j.color,
            juegoIniciado: true,
            fen: salaObj.game.fen(),
            partidaIniciada: true,
            jugadores: salaObj.jugadores
          });
        });

        io.to(sala).emit('iniciar_partida', {
          sala: sala,
          tiempoBlancas: salaObj.tiempoBlancas,
          tiempoNegras: salaObj.tiempoNegras,
          fen: salaObj.game.fen(),
          jugadores: salaObj.jugadores,
          mensaje: '¡Revancha aceptada! Nuevos colores asignados.'
        });

        iniciarTemporizadorSala(sala, io);
      }
    } catch (err) {
      console.error("Error al aceptar revancha:", err);
    }
  });

  socket.on('disconnect', async () => {
    try {
      console.log(`Usuario desconectado temporalmente: ${socket.id}`);

      if (global.colaEspera) {
        global.colaEspera = global.colaEspera.filter(item => item.socketId !== socket.id);
      }

      for (const [key, sId] of Object.entries(global.usuariosConectados)) {
        if (sId === socket.id) {
          delete global.usuariosConectados[key];
        }
      }

      for (const salaId in salas) {
        const sala = salas[salaId];
        const jugadorEnSala = sala.jugadores.find(j => j.id === socket.id);

        if (jugadorEnSala) {
          if (sala.partidaIniciada && !sala.gameOver) {
            io.to(salaId).emit('notificacion', `⚠️ Tu oponente se ha desconectado. Esperando reconexión (30s)...`);

            global.temporizadoresDesconexion[socket.id] = setTimeout(async () => {
              await procesarAbandonoYActualizarElo(salaId, io, socket.id);
              sala.jugadores = sala.jugadores.filter(j => j.id !== socket.id);
              if (sala.jugadores.length === 0) {
                destruirSala(salaId);
              } else {
                io.to(salaId).emit('jugador_desconectado');
              }
              delete global.temporizadoresDesconexion[socket.id];
            }, 30000);

          } else {
            sala.jugadores = sala.jugadores.filter(j => j.id !== socket.id);
            if (sala.jugadores.length === 0) destruirSala(salaId);
          }
        }
      }
    } catch (err) {
      console.error("Error en desconexión:", err);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Servidor corriendo en el puerto ${PORT}`);
});
